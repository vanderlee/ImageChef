export default class ColorPicker {
  constructor(element: HTMLElement, options: {
    inlineFrame: boolean;
    alpha: boolean;
    colorFormat: string;
    parts: string[];
    part: Record<string, { size: number }>;
  });
  getColor(format?: string): string;
  setColor(color: string): void;
}
