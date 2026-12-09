import type { OpsPortalIdentity } from '@/lib/ops/client/portal'
import { listOpsCustomerSupportAttachments, listOpsCustomerSupportMessages } from '@/lib/ops/client/customerSupport'

export type SupportSection = 'messages' | 'attachments'
type Message = { reference: string; author: string; createdAt: string | null; body: string }
type Attachment = { reference: string; name: string; bytes: number }
export type SupportHistoryPage = { nextCursor: string | null } & (
  { section: 'messages'; items: Message[] } | { section: 'attachments'; items: Attachment[] }
)

type MessageResponse = Pick<Awaited<ReturnType<typeof listOpsCustomerSupportMessages>>, 'data' | 'nextCursor'>

export function supportMessagePage(result: MessageResponse): SupportHistoryPage {
  return {
    section: 'messages',
    items: result.data.map(message => ({
      reference: message.message_reference, author: message.author_type, createdAt: message.created_at, body: message.body,
    })),
    nextCursor: result.nextCursor ?? null,
  }
}

export async function readSupportHistory(identity: OpsPortalIdentity, reference: string, section: SupportSection, cursor?: string, signal?: AbortSignal): Promise<SupportHistoryPage> {
  if (section === 'messages') return supportMessagePage(await listOpsCustomerSupportMessages(identity, reference, cursor, signal))
  const result = await listOpsCustomerSupportAttachments(identity, reference, cursor, signal)
  return {
    section: 'attachments',
    items: result.data.map(file => ({ reference: file.attachment_reference, name: file.file_name, bytes: file.byte_size })),
    nextCursor: result.nextCursor ?? null,
  }
}
