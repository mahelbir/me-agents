export type IdeSelection = {
  filePath: string;
  displayPath: string;
  text: string;
  lineStart: number;
  lineEnd: number;
  isEmpty: boolean;
};

export type IdeConnection = { ideName: string; bridgeId: string; pendingSelection: IdeSelection | null };

export type IdeMention = { filePath: string; lineStart: number | null; lineEnd: number | null };

declare module "claude-code" {
  interface PluginState {
    "ide-selection": {
      connection: IdeConnection | null;
      selectionNote: StateFamily<string | null>;
      hasSelectionNotes: boolean;
      instructionPaths: string[];
    };
  }
}
