export interface TessaWidgetPlugin {
  setSnapshot(options: { json: string }): Promise<void>;
}
declare const TessaWidget: TessaWidgetPlugin;
export { TessaWidget };
