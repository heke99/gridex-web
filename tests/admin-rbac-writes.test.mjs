import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nativeRequire = createRequire(import.meta.url)
const actorId = '11111111-1111-4111-8111-111111111111'
const targetId = '22222222-2222-4222-8222-222222222222'
const newUserId = '33333333-3333-4333-8333-333333333333'
const roles = { super_admin: 'role-super', pricing_manager: 'role-pricing' }
const permissions = { 'rbac.write': 'perm-rbac', 'admin.access': 'perm-admin', 'customer_messages.read': 'perm-messages' }

// The hosted database lets signed-in browsers read these tables but accepts
// changes only from the server (migration gridex_web_server_owned_rbac).
const serverOwned = new Set(['roles', 'permissions', 'role_permissions', 'user_roles', 'user_permissions'])
const primaryKeys = { role_permissions: ['role_id', 'permission_id'], user_permissions: ['user_id', 'permission_id'] }

// Executes the real actions, pages and admin guards against an in-memory database.
function fixture({ granted = ['admin.access', 'rbac.write'], actorRole = 'super_admin', roleInsertError } = {}) {
  const state = {
    authDeletes: [],
    tables: {
      roles: Object.entries(roles).map(([name, id]) => ({ id, name, description: null })),
      permissions: Object.entries(permissions).map(([name, id]) => ({ id, name, description: null })),
      role_permissions: [{ role_id: roles.super_admin, permission_id: permissions['rbac.write'] }],
      user_permissions: [],
      user_roles: [
        { id: 'a', user_id: actorId, role: actorRole, company_id: null, status: 'active', is_active: true },
        { id: 'b', user_id: targetId, role: 'staff', company_id: null, status: 'active', is_active: true },
      ],
      user_profiles: [
        { id: actorId, email: 'admin@example.invalid', full_name: 'Synthetic Admin' },
        { id: targetId, email: 'staff@example.invalid', full_name: 'Synthetic Staff' },
      ],
      permission_audit: [],
    },
  }
  class Query {
    constructor(table, privileged) {
      assert.ok(Object.hasOwn(state.tables, table), `Unexpected table ${table}`)
      Object.assign(this, { table, privileged, filters: [] })
    }
    select() { return this }
    order() { return this }
    range() { return this }
    returns() { return this }
    eq(key, value) { this.filters.push(row => row[key] === value); return this }
    is(key, value) { this.filters.push(row => (row[key] ?? null) === value); return this }
    in(key, values) { this.filters.push(row => values.includes(row[key])); return this }
    insert(input) { this.input = input; return this }
    upsert(input) { this.input = input; this.merge = true; return this }
    update(patch) { this.patch = patch; return this }
    delete() { this.deleting = true; return this }
    single() { this.one = true; return this }
    maybeSingle() { this.one = true; return this }
    then(done, failed) { return Promise.resolve().then(() => this.execute()).then(done, failed) }
    execute() {
      if ((this.input || this.patch || this.deleting) && serverOwned.has(this.table) && !this.privileged) {
        return { data: null, error: { code: '42501', message: `permission denied for table ${this.table}` } }
      }
      const table = state.tables[this.table]
      // Row security shows a signed-in browser only its own roles.
      if (this.table === 'user_roles' && !this.privileged) this.filters.push(row => row.user_id === actorId)
      if (this.input && this.table === 'user_roles' && roleInsertError) return { data: null, error: roleInsertError }
      if (this.input) {
        const keys = primaryKeys[this.table] ?? ['id']
        const existing = this.merge && table.find(row => keys.every(key => row[key] !== undefined && row[key] === this.input[key]))
        if (existing) Object.assign(existing, this.input)
        else table.push({ ...(primaryKeys[this.table] ? {} : { id: `${this.table}-${table.length}` }), ...this.input })
        return { data: null, error: null }
      }
      const rows = table.filter(row => this.filters.every(matches => matches(row)))
      if (this.patch) for (const row of rows) Object.assign(row, this.patch)
      if (this.deleting) state.tables[this.table] = table.filter(row => !rows.includes(row))
      return { data: structuredClone(this.one ? rows[0] ?? null : rows), error: null, count: rows.length }
    }
  }
  const client = privileged => ({
    auth: {
      async getUser() { return { data: { user: { id: actorId, email: 'admin@example.invalid' } }, error: null } },
      admin: {
        async createUser() { return { data: { user: { id: newUserId } }, error: null } },
        async deleteUser(id) { state.authDeletes.push(id); return { error: null } },
      },
    },
    from: table => new Query(table, privileged),
    async rpc(name) {
      assert.equal(name, 'gridex_my_permissions_v1')
      return { data: granted, error: null }
    },
  })
  const modules = new Map()
  function load(file) {
    if (modules.has(file)) return modules.get(file).exports
    const loadedModule = { exports: {} }
    modules.set(file, loadedModule)
    const source = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText
    vm.runInNewContext(source, {
      module: loadedModule, exports: loadedModule.exports, FormData, URLSearchParams, Error, Date, console,
      require(specifier) {
        if (specifier === 'react/jsx-runtime') return nativeRequire(specifier)
        if (specifier === 'next/cache') return { revalidatePath() {} }
        if (specifier === 'next/link') return { default: 'a' }
        if (specifier === 'next/navigation') return { redirect(path) { throw new Error(`REDIRECT ${path}`) } }
        if (specifier === '@/lib/supabase/server') return { createSupabaseServerClient: async () => client(false) }
        if (specifier === '@/lib/supabase/service') return { supabaseService: client(true) }
        const candidate = specifier.startsWith('@/') ? resolve(root, specifier.slice(2)) : resolve(dirname(file), specifier)
        const path = [`${candidate}.ts`, `${candidate}.tsx`].find(value => existsSync(value))
        assert.ok(path, `Unexpected boundary import: ${specifier}`)
        return load(path)
      },
    }, { filename: file })
    return loadedModule.exports
  }
  return {
    state,
    catalog: load(resolve(root, 'app/admin/rbac/actions.ts')),
    assignments: load(resolve(root, 'app/admin/rbac/assignments/actions.ts')),
    page: name => load(resolve(root, `app/admin/rbac/${name}/page.tsx`)).default({}),
  }
}

function form(values) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...[tree.props?.children].flat(Infinity).flatMap(nodes)] : []
const grant = (role, permission, enabled) => form({ role_id: roles[role], permission_id: permissions[permission], enabled: String(enabled) })
const roleOf = (state, userId, role) => state.tables.user_roles.find(row => row.user_id === userId && row.role === role)

test('a role permission can be granted and removed, and both changes are audited', async () => {
  const { state, catalog } = fixture()
  const has = () => state.tables.role_permissions.some(row => row.role_id === roles.pricing_manager && row.permission_id === permissions['customer_messages.read'])
  await catalog.toggleRolePermission(grant('pricing_manager', 'customer_messages.read', true))
  assert.equal(has(), true)
  await catalog.toggleRolePermission(grant('pricing_manager', 'customer_messages.read', false))
  assert.equal(has(), false)
  assert.deepEqual(state.tables.permission_audit.map(row => row.metadata.enabled), [true, false])
})

test('roles and permissions can be created', async () => {
  const { state, catalog } = fixture()
  await catalog.createRole(form({ name: 'message_editor', description: 'Kundutskick' }))
  await catalog.createPermission(form({ name: 'spot.publish' }))
  assert.equal(state.tables.roles.at(-1).name, 'message_editor')
  assert.equal(state.tables.permissions.at(-1).name, 'spot.publish')
})

test('a direct permission can be granted to and removed from one person', async () => {
  const { state, assignments } = fixture()
  const change = enabled => assignments.setUserPermissionOverride(form({ user_id: targetId, permission_id: permissions['customer_messages.read'], enabled: String(enabled) }))
  await change(true)
  assert.deepEqual(state.tables.user_permissions.map(row => row.user_id), [targetId])
  await change(false)
  assert.equal(state.tables.user_permissions.length, 0)
})

test('a role can be given, taken back and given again without touching company roles', async () => {
  const { state, assignments } = fixture()
  const companyRole = { id: 'c', user_id: targetId, role: 'pricing_manager', company_id: 'company', status: 'active', is_active: true }
  state.tables.user_roles.push({ ...companyRole })
  const change = active => assignments.setUserRoleActive(form({ user_id: targetId, role: 'pricing_manager', active: String(active) }))
  const globalRoles = () => state.tables.user_roles.filter(row => row.user_id === targetId && row.role === 'pricing_manager' && row.company_id === null)
  for (const active of [true, false, true]) {
    await change(active)
    assert.deepEqual(globalRoles().map(row => [row.is_active, row.status]), [[active, active ? 'active' : 'inactive']])
  }
  assert.deepEqual(state.tables.user_roles.find(row => row.id === 'c'), companyRole)
})

test('deactivating a person switches off every role', async () => {
  const { state, assignments } = fixture()
  await assignments.deactivateUser(form({ user_id: targetId }))
  assert.deepEqual([roleOf(state, targetId, 'staff').is_active, roleOf(state, targetId, 'staff').status], [false, 'inactive'])
  assert.equal(roleOf(state, actorId, 'super_admin').is_active, true)
})

test('console access alone never changes roles or permissions', async () => {
  for (const granted of [['admin.access'], ['admin.access', 'rbac.read', 'rbac.assign', 'rbac.manage']]) {
    const { state, catalog, assignments, page } = fixture({ granted, actorRole: 'customer_service_agent' })
    const before = structuredClone(state.tables)
    for (const attempt of [
      () => catalog.createRole(form({ name: 'x' })),
      () => catalog.createPermission(form({ name: 'x' })),
      () => catalog.toggleRolePermission(grant('pricing_manager', 'rbac.write', true)),
      () => assignments.createUserWithRole(form({ email: 'x@example.invalid', role: 'super_admin' })),
      () => assignments.setUserRoleActive(form({ user_id: actorId, role: 'super_admin', active: 'true' })),
      () => assignments.setUserPermissionOverride(form({ user_id: actorId, permission_id: permissions['rbac.write'], enabled: 'true' })),
      () => assignments.deactivateUser(form({ user_id: targetId })),
    ]) await assert.rejects(attempt, /Permission denied/)
    assert.deepEqual(state.tables, before)
    await assert.rejects(() => page('assignments'), /REDIRECT \/admin/)
    for (const name of ['roles', 'permissions']) {
      const buttons = nodes(await page(name)).filter(node => node.type === 'button')
      assert.ok(buttons.length > 0 && buttons.every(button => button.props.disabled === true), `${name} is read only`)
    }
  }
})

test('nobody can lock themselves or every super admin out', async () => {
  const { state, catalog, assignments } = fixture()
  const before = structuredClone(state.tables)
  await assert.rejects(() => assignments.deactivateUser(form({ user_id: actorId })))
  await assert.rejects(() => assignments.setUserRoleActive(form({ user_id: actorId, role: 'super_admin', active: 'false' })))
  for (const permission of ['rbac.write', 'admin.access']) await assert.rejects(() => catalog.toggleRolePermission(grant('super_admin', permission, false)))
  assert.deepEqual(state.tables, before)
})

test('the assignment page shows the roles of other people', async () => {
  const { page } = fixture()
  const table = nodes(await page('assignments')).find(node => node.props?.userRoles)
  assert.deepEqual(table.props.userRoles.map(row => row.user_id).sort(), [actorId, targetId])
})

test('a new person gets the chosen role, and a failed role removes the new account', async () => {
  const newPerson = () => form({ email: 'new@example.invalid', full_name: 'New', role: 'pricing_manager' })
  const { state, assignments } = fixture()
  await assignments.createUserWithRole(newPerson())
  assert.equal(roleOf(state, newUserId, 'pricing_manager').is_active, true)
  assert.deepEqual(state.authDeletes, [])
  const failing = fixture({ roleInsertError: { code: 'XX000', message: 'Synthetic role storage failure' } })
  await assert.rejects(() => failing.assignments.createUserWithRole(newPerson()), /Synthetic role storage failure/)
  assert.deepEqual(failing.state.authDeletes, [newUserId])
})

test('super admins and holders of spot.publish may publish a price month', () => {
  const file = resolve(root, 'lib/admin/spotAccess.ts')
  const loadedModule = { exports: {} }
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { module: loadedModule, exports: loadedModule.exports })
  const { canPublishSpotBasis } = loadedModule.exports
  assert.equal(canPublishSpotBasis({ roles: ['super_admin'], permissions: ['admin.access'] }), true)
  assert.equal(canPublishSpotBasis({ roles: ['admin'], permissions: [] }), true)
  assert.equal(canPublishSpotBasis({ roles: ['staff'], permissions: ['spot.publish'] }), true)
  assert.equal(canPublishSpotBasis({ roles: ['pricing_manager'], permissions: ['admin.access', 'spot.write'] }), false)
})
