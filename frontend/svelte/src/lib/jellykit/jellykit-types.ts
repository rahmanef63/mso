export type JellykitOfficialCategoryId =
  | "pdf"
  | "images"
  | "media"
  | "developer"
  | "data"
  | "text"
  | "design"
  | "files"
  | "utilities"
  | "business"
  | "career"
  | "social"
  | "security";

export type JellykitViewId = JellykitOfficialCategoryId | "video" | "audio";

export type JellykitAttribution = {
  readonly label: string;
  readonly aboutUrl: string;
  readonly developerHandle: string;
  readonly developerUrl: string;
};

export type JellykitToolEntry = {
  readonly slug: string;
  readonly label: string;
  readonly categories: readonly JellykitOfficialCategoryId[];
};

export type JellykitCategorySnapshot = {
  readonly id: JellykitOfficialCategoryId;
  readonly path: string;
  readonly toolSlugs: readonly string[];
};

export type JellykitCatalogSnapshot = {
  readonly schemaVersion: number;
  readonly catalogVersion: string;
  readonly generatedAt: string;
  readonly sourceOrigin: string;
  readonly sourceUrls: readonly string[];
  readonly attribution: JellykitAttribution;
  readonly categories: readonly JellykitCategorySnapshot[];
  readonly mediaSubsets: {
    readonly video: readonly string[];
    readonly audio: readonly string[];
  };
  readonly tools: readonly JellykitToolEntry[];
};

export type JellykitViewMeta = {
  readonly id: JellykitViewId;
  readonly title: string;
  readonly shortLabel: string;
  readonly officialCategoryId: JellykitOfficialCategoryId;
  readonly officialPath: string;
  readonly officialUrl: string;
  readonly appId: string;
  readonly isMediaSubset: boolean;
  readonly priority: boolean;
  readonly count: number;
};

export type JellykitResolvedTool = {
  readonly slug: string;
  readonly label: string;
  readonly url: string;
  readonly categories: readonly JellykitOfficialCategoryId[];
  readonly crossCategory: boolean;
};

export type JellykitWindowBucket = {
  readonly activeView: JellykitViewId | null;
  readonly query: string;
  readonly selectedSlug: string | null;
};
