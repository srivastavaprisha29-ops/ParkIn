import QRCode from 'qrcode';
export async function parkingPassQr(token){
 if(typeof token!=='string'||token.length!==43||!/^[A-Za-z0-9_-]+$/.test(token))throw new TypeError('Invalid pass token');
 return QRCode.toDataURL(token,{errorCorrectionLevel:'M',margin:4,width:320,type:'image/png'});
}
