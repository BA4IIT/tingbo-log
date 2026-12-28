export interface StickerDefinition {
  id: string;
  label: string;
  /** Relative path of the bundled image under the web app. */
  file: string;
}

/**
 * Built-in chat stickers. Stickers are sent as lightweight IDs and rendered
 * from each client's bundled assets, so they do not consume upload storage.
 */
export const CHAT_STICKERS: StickerDefinition[] = [
  { id: '73', label: '73', file: 'stickers/73.svg' },
  { id: 'cq', label: 'CQ', file: 'stickers/cq.svg' },
  { id: 'qsl', label: 'QSL', file: 'stickers/qsl.svg' },
  { id: 'roger', label: '抄收了', file: 'stickers/roger.svg' },
  { id: 'signal59', label: '信号 59', file: 'stickers/signal59.svg' },
  { id: 'listening', label: '守听中', file: 'stickers/listening.svg' },
  { id: 'relay', label: '中继抄收', file: 'stickers/relay.svg' },
  { id: 'cheers', label: '干杯', file: 'stickers/cheers.svg' },
];

export const CHAT_STICKER_IDS: string[] = CHAT_STICKERS.map((s) => s.id);

export function findSticker(id: unknown): StickerDefinition | undefined {
  return CHAT_STICKERS.find((s) => s.id === id);
}
