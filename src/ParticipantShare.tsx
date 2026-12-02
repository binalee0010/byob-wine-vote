import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Notice } from './SiteChrome';

// Same markup and classes as the blind app's ParticipantShare; the address comes from the vote's own participant link.
export default function ParticipantShare({ url }: { url: string }) {
  const [qr, setQr] = useState('');
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    let stopped = false;
    QRCode.toDataURL(url, { width: 256, margin: 4, color: { dark: '#682339', light: '#ffffff' } })
      .then(value => { if (!stopped) setQr(value); })
      .catch(() => { if (!stopped) setFeedback('QR 코드를 만들지 못했습니다. 주소를 복사해 주세요.'); });
    return () => { stopped = true; };
  }, [url]);
  async function copy() {
    try { await navigator.clipboard.writeText(url); setFeedback('참가자 주소를 복사했습니다.'); }
    catch { setFeedback('주소를 길게 누르거나 선택해 복사해 주세요.'); }
  }
  return <details className="panel participant-share">
    <summary>참가자 입장 주소·QR</summary>
    <div className="participant-share-content"><div>
      <a className="share-url" href={url} target="_blank" rel="noopener noreferrer">{url}</a>
      <button type="button" onClick={() => void copy()}>주소 복사</button>
      <Notice>{feedback}</Notice>
    </div>
    {qr && <img className="qr" src={qr} alt="참가자 입장 주소 QR 코드" width={256} height={256} />}</div>
  </details>;
}
