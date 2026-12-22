export type IdeSelection = {
  selectionId: string;
  filePath: string;
  displayPath: string;
  text: string;
  lineStart: number;
  lineEnd: number;
  isEmpty: boolean;
};

export type IdeMention = { filePath: string; lineStart: number | null; lineEnd: number | null };

export type IdeUpdate = {
  ideCursor: string;
  ideName: string | null;
  selection?: IdeSelection | null;
  mentions: IdeMention[];
};

export type PendingSelection = IdeSelection & { ideName: string };

declare module "claude-code" {
  interface PluginState {
    "ide-selection": {
      pendingSelection: PendingSelection | null;
      usedSelectionId: string | null;
      selectionNote: StateFamily<string | null>;
    };
  }
}
