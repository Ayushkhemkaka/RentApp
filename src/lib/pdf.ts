import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

export function esc(s: string | number | null | undefined): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export const PDF_STYLE = `
  body { font-family: -apple-system, Roboto, 'Noto Sans', sans-serif; font-size: 12px; color: #111; line-height: 1.5; padding: 24px; }
  h1 { font-size: 20px; text-align: center; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 18px 0 6px; }
  .muted { color: #555; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0; }
  td, th { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
  .right { text-align: right; }
  .sig { display: inline-block; width: 45%; margin-top: 32px; vertical-align: top; }
  .sig .line { border-top: 1px solid #333; margin-top: 36px; padding-top: 4px; }
  ol li { margin-bottom: 6px; }
`;

export async function htmlToPdf(html: string): Promise<string> {
  const { uri } = await Print.printToFileAsync({ html });
  return uri;
}

export async function sharePdf(uri: string, title: string) {
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title });
  }
}

export async function sha256OfFile(uri: string): Promise<string> {
  const bytes = await new File(uri).bytes();
  const hash = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
