/** `blob` を、部屋の名前と今の日時を付けた名前で端末に保存する */
export function downloadPng(blob: Blob, title: string): void {
  const now = new Date();
  const [year, ...rest] = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()];
  const [month, day, hour, minute, second] = rest.map((value) => String(value).padStart(2, '0'));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${title || '絵チャNEO'}_${year}${month}${day}-${hour}${minute}${second}.png`;
  link.click();
  // すぐに消すと、保存を始める前に読めなくなるブラウザがある
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
