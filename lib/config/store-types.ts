export interface CustomProviderConn {
  baseUrl: string;
  protocol?: "openai" | "anthropic";
  models?: string[];
}

export interface OAuthBundle {
  kind: "oauth";
  access: string;
  refresh?: string;
  expires: number;
  accountId?: string;
  ghToken?: string;
  copilotToken?: string;
}

export interface OsConfig {
  keys?: Record<string, string>;
  provider?: string;
  model?: string;
  customProviders?: Record<string, CustomProviderConn>;
  oauthTokens?: Record<string, OAuthBundle>;
  tokenSaver?: "off" | "caveman" | "ponytail";
  /** @deprecated back-compat read alias for keys.anthropic. */
  anthropicApiKey?: string;
}
