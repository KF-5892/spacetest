// ファイルに保存する。share なら、写真に入れたり送ったりできるよう、スマホの共有の画面を開く。使う人が途中でやめたら false
export async function save(name: string, data: Blob, share = false): Promise<boolean> {
  const file = new File([data], name, { type: data.type });
  if (share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') return false;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  return true;
}

export const saveCsv = (name: string, text: string): Promise<boolean> => save(name, new Blob([text], { type: 'text/csv' }));
