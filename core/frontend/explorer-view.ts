export type ExplorerView = {
  id: string;
  banner: string;
  description: string;
  initialContent?: string;
};

export type OpenExplorerView = (view: ExplorerView) => void;
