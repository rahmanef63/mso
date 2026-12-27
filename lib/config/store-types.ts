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
  /** Owner-level Alfa visibility only. Keys are canonical runtime provider/model refs. */
  disabledAlfaModels?: string[];
  /** Server-only. Replacing a credential invalidates even an A → B → A request. */
  alfaEpochs?: Record<string, string>;
  alfaPreferences?: { seed: string; accounts: Record<string, string[]> };
  keys?: Record<string, string>;
  provider?: string;
  model?: string;
  customProviders?: Record<string, CustomProviderConn>;
  oauthTokens?: Record<string, OAuthBundle>;
  tokenSaver?: "off" | "caveman" | "ponytail";
  /** @deprecated back-compat read alias for keys.anthropic. */
  anthropicApiKey?: string;
}
