// 여정(DEV). A안은 보관하고 B안을 기본으로 연다.
import {S} from './core.js'
import a from './trips_a.js'
import b from './trips_b.js'
export const VIEWS=[['a','A안',a],['b','B안',b]],FIRST_VIEW='b'
export default ctx=>VIEWS.find(v=>v[0]===(S.tripView||FIRST_VIEW))[2](ctx)
