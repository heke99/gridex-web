import * as React from 'react'
import {View,Text} from 'react-native'
import type {MobileBrand} from '../../../packages/mobile-foundation/src/brand'
import {retailQuarterView,type RetailSelection} from '../../../packages/mobile-foundation/src/retailPrices'

export function RetailQuarter({theme,...selection}:RetailSelection&{theme:MobileBrand['theme']}){
 const view=retailQuarterView(selection)
 const style={color:theme.text}
 return <View style={{gap:8}}>
   {view&&<Text accessibilityRole="header" style={style}>{view.title}</Text>}
   <Text accessibilityLiveRegion="polite" style={style}>{view?.price??'Avtalspris saknas'}</Text>
   {view?.caption&&<Text style={style}>{view.caption}</Text>}
 </View>
}
