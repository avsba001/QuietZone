export type Profile={level:number;kbps:number;stereo:boolean;music:boolean;dtx:boolean}
export function publishOptions(p:Profile){
 return {audioPreset:{maxBitrate:p.kbps*1000},dtx:p.dtx,forceStereo:p.stereo}
}
