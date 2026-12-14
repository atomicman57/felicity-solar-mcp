/** Partial test doubles implement only the members exercised by each test. */
export const fake = <T>(value: unknown): T => value as T;

export interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}
export const toolResult = (value: unknown): ToolResult => value as ToolResult;
export interface CommandBody {
  deviceCommands: {
    fieldName?: string;
    fieldValue?: number | string;
    fieldValueHigh?: number;
    fieldValueLow?: number;
  }[];
}
