export type ProcessOptions = {
  ignoreZeroCoordinates: boolean;
  matchVariantSidecars: boolean;
};

export type ProcessRequest = {
  inputPath: string;
  outputPath: string;
  options: ProcessOptions;
};

export type ProgressUpdate = {
  processed: number;
  total: number;
  currentFile: string | null;
  level: "info" | "warn" | "error";
  message: string;
};

export type ProblemFile = {
  filePath: string;
  message: string;
};

export type FolderTreeNode = {
  name: string;
  path: string;
  kind: "file" | "directory";
  children: Array<FolderTreeNode>;
};

export type FileOutcomeTag =
  | "metadata merged"
  | "mirrored metadata"
  | "metadata skipped"
  | "synced file time"
  | "restored MOV"
  | "copied only"
  | "warning";

export type SidecarMatchStrategy = "exact" | "fuzzy" | "title" | "variant" | "none";

export type SidecarMatchSummary = {
  exact: number;
  fuzzy: number;
  title: number;
  variant: number;
  none: number;
};

export type FileOutcome = {
  filePath: string;
  tags: Array<FileOutcomeTag>;
  message: string | null;
  sidecarMatchStrategy?: SidecarMatchStrategy;
};

export type ProcessReport = {
  processedCount: number;
  outputPath: string;
  metadataMergedFiles: Array<string>;
  metadataMirroredFiles: Array<string>;
  syncedFileTimeFiles: Array<string>;
  restoredMovFiles: Array<string>;
  skippedMetadataFiles: Array<string>;
  problemFiles: Array<ProblemFile>;
  fileOutcomes: Array<FileOutcome>;
  sidecarMatchSummary: SidecarMatchSummary;
  folderTree: Array<FolderTreeNode>;
};

export type ProcessSummary = {
  processed: number;
  total: number;
  jsonRemoved: number;
  warnings: Array<string>;
  durationMs: number;
  report: ProcessReport;
};

export type TimestampSyncReport = {
  processedCount: number;
  successCount: number;
};

export type DateStep =
  | "keep"
  | "modifiedToCreated"
  | "createdToModified"
  | "earliest"
  | "taken";

export type ArrangeStep =
  | "keep"
  | "yearMonth"
  | "year"
  | "mergeMonths"
  | "flattenAll";

export type SplitScope = "perFolder" | "together";

export type SplitStep =
  | { kind: "none" }
  | { kind: "bySize" | "byCount"; folders: number; scope: SplitScope }
  | { kind: "maxFiles"; filesPerFolder: number; scope: SplitScope };

export type OrganiseRecipe = {
  dates: DateStep;
  arrange: ArrangeStep;
  split: SplitStep;
  removeEmptyFolders: boolean;
  /** Names photos and videos after their date. */
  renameByDate?: boolean;
  /** Puts videos and screenshots under folders of their own. */
  separateTypes?: boolean;
  /** Moves all but one of each set of identical files aside. */
  moveDuplicates?: boolean;
  reviewCopy: boolean;
};

export type OrganiseRequest = {
  targetPath: string;
  recipe: OrganiseRecipe;
  /** Empty folder that receives the organised copy, leaving the original untouched. */
  outputPath?: string;
};

export type ResultFolder = {
  folder: string;
  fileCount: number;
  sizeBytes: number;
};

export type SplitCorrection = {
  folder: string;
  requested: number;
  applied: number;
};

export type OrganisePreview = {
  folders: Array<ResultFolder>;
  jsonCount: number;
  moveCount: number;
  dateCount: number;
  emptyFolderCount: number;
  /** Files that lack the date the chosen step needs. */
  undatedCount: number;
  duplicateCount: number;
  /** Unapplied review copies in the folder, which are left alone. */
  reviewCopyCount: number;
  corrections: Array<SplitCorrection>;
};

export type PostProcessReport = {
  targetPath: string;
  movedFilesCount: number;
  removedFoldersCount: number;
  problemFiles: Array<ProblemFile>;
  tempFolderPath?: string;
  /** Set when the result was saved to a new folder. */
  outputPath?: string;
  resultFolders?: Array<ResultFolder>;
  timestampSyncReport?: TimestampSyncReport;
};

export type PostProcessSummary = {
  warnings: Array<string>;
  durationMs: number;
  report: PostProcessReport;
};

export type FinalizeTempOrganiseRequest = {
  targetPath: string;
  tempFolderPath: string;
};

export type FinalizeTempOrganiseResult = {
  applied: boolean;
  targetPath: string;
  /** Set when the Trash refused the replaced originals, which stay here. */
  originalsFolderPath?: string;
};

export type AvailableUpdate = {
  version: string;
  action: "install" | "download";
};

export type TakeoutApi = {
  checkForUpdate: () => Promise<AvailableUpdate | null>;
  installUpdate: () => Promise<void>;
  onUpdateProgress: (listener: (percent: number) => void) => () => void;
  selectFolder: (
    title?: string,
    defaultPath?: string,
  ) => Promise<string | null>;
  processFolder: (request: ProcessRequest) => Promise<ProcessSummary>;
  abortProcess: () => Promise<boolean>;
  openFolder: (folderPath: string) => Promise<void>;
  saveReport: (
    defaultFileName: string,
    report: ProcessSummary,
  ) => Promise<boolean>;
  onProgress: (listener: (payload: ProgressUpdate) => void) => () => void;
  previewOrganise: (request: OrganiseRequest) => Promise<OrganisePreview>;
  postProcessFolder: (
    request: OrganiseRequest,
  ) => Promise<PostProcessSummary>;
  onOrganiseProgress: (
    listener: (payload: ProgressUpdate) => void,
  ) => () => void;
  finalizeTempOrganise: (
    request: FinalizeTempOrganiseRequest,
  ) => Promise<FinalizeTempOrganiseResult>;
  validatePaths: (
    inputPath: string,
    outputPath: string,
  ) => Promise<{
    valid: boolean;
    errors: Array<{ type: string; message: string }>;
  }>;
};
