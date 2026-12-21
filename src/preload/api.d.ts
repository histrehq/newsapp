import type { DataApi, DataEvent, DataMethod, Rect } from '@shared/types';

declare global {
  interface Window {
    newsapp: {
      call<M extends DataMethod>(method: M, ...args: Parameters<DataApi[M]>): Promise<ReturnType<DataApi[M]>>;
      on(listener: (event: DataEvent) => void): () => void;
      setKey(value: string): Promise<boolean>;
      clearKey(): Promise<boolean>;
      /** `story` is the story whose link this is, so that the page can be saved with it. */
      showPage(url: string, rect: Rect, story: number | null): void;
      hidePage(): void;
      closePage(): void;
      openExternal(url: string): void;
      /** Called when the reader comes to this window or leaves it. */
      onActive(listener: (active: boolean) => void): void;
      /** Seconds since the reader last touched the keyboard or pointer. */
      idleSeconds(): Promise<number>;
      /** Draws the window at this share of its designed size. */
      setZoom(factor: number): void;
      /** Called when the reader asks for bigger (1), smaller (-1) or the default (0) text from the menu. */
      onTextSize(listener: (step: number) => void): void;
    };
  }
}

export {};
