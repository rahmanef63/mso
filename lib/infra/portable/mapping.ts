// Wire names are stable environment-key identifiers; native storage remains independent.
export const FIELD_MAP:Record<string,Record<string,string>>={
  'google-oauth-app':{GOOGLE_CLIENT_ID:'clientId',GOOGLE_CLIENT_SECRET:'clientSecret'},
  'google-search-console':{GOOGLE_APP_CONNECTION:'appConnection'},
  'google-analytics':{GOOGLE_APP_CONNECTION:'appConnection'},
  github:{GITHUB_TOKEN:'apiKey',GH_OWNER:'owner'},
  dokploy:{DOKPLOY_API_URL:'apiUrl',DOKPLOY_API_KEY:'apiKey',DOKPLOY_PUBLIC_IP:'publicIp'},
  cloudflare:{CLOUDFLARE_API_TOKEN:'apiToken',CLOUDFLARE_ZONE_ID:'zoneId',CLOUDFLARE_ACCOUNT_ID:'accountId'},
  hostinger:{HOSTINGER_API_TOKEN:'apiToken',HOSTINGER_MAIL_API_TOKEN:'mailApiToken',HOSTINGER_MAIL_ORDER_ID:'mailOrderId'},
  composio:{COMPOSIO_API_KEY:'apiKey',COMPOSIO_ORG_API_KEY:'orgApiKey'},
  'convex-cloud':{CONVEX_TEAM_ACCESS_TOKEN:'teamToken',CONVEX_PERSONAL_ACCESS_TOKEN:'personalToken',CONVEX_DEPLOY_KEY:'deployKey',CONVEX_DEPLOYMENT_NAME:'deploymentName'},
  convex:{CONVEX_TEAM_ACCESS_TOKEN:'teamToken',CONVEX_PERSONAL_ACCESS_TOKEN:'personalToken',CONVEX_DEPLOY_KEY:'deployKey',CONVEX_DEPLOYMENT_NAME:'deploymentName',CONVEX_ADMIN_KEY:'adminKey',CONVEX_URL:'apiUrl'},
  vercel:{VERCEL_TOKEN:'apiKey',VERCEL_TEAM_ID:'teamId'},
  stripe:{STRIPE_SECRET_KEY:'apiKey',STRIPE_PUBLISHABLE_KEY:'publishableKey',STRIPE_WEBHOOK_SECRET:'webhookSecret'},
  resend:{RESEND_API_KEY:'apiKey',RESEND_FROM_DOMAIN:'fromDomain'},
  linear:{LINEAR_API_KEY:'apiKey'},
  clerk:{CLERK_SECRET_KEY:'apiKey',NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:'publishableKey',NEXT_PUBLIC_CLERK_FRONTEND_API_URL:'frontendUrl'},
  supabase:{SUPABASE_ACCESS_TOKEN:'managementToken',SUPABASE_ORG_ID:'organizationId'},
  doku:{DOKU_CLIENT_ID:'paymentClientId',DOKU_SECRET_KEY:'paymentSecretKey',DOKU_ENV:'paymentEnvironment',DOKU_MCP_CLIENT_ID:'mcpClientId',DOKU_MCP_API_KEY:'mcpApiKey',DOKU_MCP_ENV:'environment'},
  telegram:{TELEGRAM_BOT_TOKEN:'botToken',TELEGRAM_WEBHOOK_SECRET:'webhookSecret'},
  discord:{DISCORD_BOT_TOKEN:'botToken',DISCORD_APPLICATION_ID:'applicationId',DISCORD_PUBLIC_KEY:'publicKey'},
  mcp:{MCP_ENDPOINT:'endpoint',MCP_ACCESS_TOKEN:'accessToken',MCP_HEADER_NAME:'headerName',MCP_PRINCIPAL_LABEL:'principalLabel',MCP_ALLOWED_TOOLS:'allowedTools'},
  'mso-password':{MSO_HOST:'host',MSO_LOGIN_PASSWORD:'password',MSO_PASSWORD_EXPIRES_AT:'expiresAt'},
  'openai-app':{OPENAI_APP_ID:'appId'},
  'custom-api':{CUSTOM_API_BASE_URL:'baseUrl',CUSTOM_API_KEY:'apiKey',CUSTOM_API_HEADER:'headerName',CUSTOM_API_SCHEME:'scheme',CUSTOM_API_METHODS:'allowedMethods',CUSTOM_API_TEST_PATH:'testPath'},
  'elevenlabs-mcp':{ELEVENLABS_MCP_REGION:'region',MCP_ALLOWED_TOOLS:'allowedTools'},
  'openai-mcp':{MCP_ALLOWED_TOOLS:'allowedTools'},
};
// Stored routing facts that are re-derived from the credential shape on import, never exported.
export const DERIVED_FIELDS=new Set(['deploymentKind']);
const DIRECT:Record<string,string>={github:'classic-pat',dokploy:'admin-api-key',cloudflare:'api-token',hostinger:'api-token',convex:'self-hosted-admin',vercel:'account-token',stripe:'secret-key',resend:'api-key',linear:'personal-api-key',clerk:'instance-keys',supabase:'personal-access-token',doku:'mcp-api-key'};
export function wireMethod(provider:string,source:string,method:string){
  if(source!=='direct')return source==='native-mcp'?'provider-oauth':method;
  return provider==='composio'?(method==='organization'?'organization-token':'project-api-key'):(provider==='convex-cloud'||provider==='convex')?(method==='team'?'team-access-token':method==='deployment'?'deployment-key':method==='personal'?'personal-access-token':method==='admin'?'self-hosted-admin':method):provider==='doku'?(method==='payment'?'payment-hmac':'mcp-api-key'):provider==='hostinger'?(method==='mail'?'mail-api-token':'api-token'):DIRECT[provider]??method;
}
export function nativeMethod(provider:string,source:string,method:string){
  if(source==='native-mcp')return ['provider-oauth','dcr-oauth','mcp-oauth'].includes(method)?'provider-oauth':method;
  if(source!=='direct')return method;
  if(provider==='composio')return({'project-api-key':'project','organization-token':'organization'} as Record<string,string>)[method]??method;
  if(provider==='convex-cloud'||provider==='convex')return({'team-access-token':'team','deployment-key':'deployment','personal-access-token':'personal','self-hosted-admin':'admin'} as Record<string,string>)[method]??method;
  if(provider==='doku')return({'mcp-api-key':'mcp','payment-hmac':'payment'} as Record<string,string>)[method]??method;
  if(provider==='hostinger')return({'mail-api-token':'mail','api-token':'direct'} as Record<string,string>)[method]??method;
  return method===DIRECT[provider]?'direct':method;
}
