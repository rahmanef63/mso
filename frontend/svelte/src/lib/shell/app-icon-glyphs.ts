const GENERIC_GLYPH =
  '<path d="M12 4.2L19.5 8.5 12 12.8 4.5 8.5 12 4.2z" fill="currentColor" fill-opacity="0.26"/>'
  + '<path d="M4.5 12.4L12 16.7l7.5-4.3M4.5 16L12 20.3 19.5 16"/>';

const APP_GLYPH: Record<string, string> = {
  explorer:
    '<path d="M20 10V8H11L8 5H3v14h7" fill="currentColor" fill-opacity=".2"/>'
    + '<circle cx="15" cy="15" r="4"/><path d="m18 18 3 3"/>',
  "task-scheduler":
    '<rect x="3" y="5" width="18" height="16" rx="3" fill="currentColor" fill-opacity=".15"/>'
    + '<path d="M8 3v4m8-4v4M3 10h18M12 13v3l3 1"/>',
  "task-manager":
    '<path d="m3 6 2 2 4-5M12 6h9M3 13l2 2 4-5M12 13h9M4 20h3m5 0h9"/>',
  inspector:
    '<circle cx="10" cy="10" r="7" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M15 15l6 6M7 8h6m-6 4h3"/>',
  "shell-settings":
    '<rect x="3" y="4" width="18" height="16" rx="2" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M3 9h18M9 9v11m4-5.5h4m-2-2v4"/>',
  "media-studio":
    '<rect x="7" y="3" width="14" height="14" rx="2" fill="currentColor" fill-opacity=".18"/>'
    + '<path d="M3 7v12a2 2 0 0 0 2 2h12"/><path d="M12 7v6l5-3z" fill="currentColor"/>',
  extensions:
    '<path d="M4 5h5a3 3 0 0 1 6 0h4v5a3 3 0 0 1 0 6v4h-5a3 3 0 0 0-6 0H4v-5a3 3 0 0 0 0-6Z" fill="currentColor" fill-opacity=".22"/>',
  assistant:
    '<path d="M3 7q0-3 3-3h12q3 0 3 3v7q0 3-3 3h-7l-6 4v-4q-2 0-2-3Z" fill="currentColor" fill-opacity=".2"/>'
    + '<path d="M8 11h.1m4 0h.1m4 0h.1" stroke-width="2.8"/>',
  files: '<path d="M3 5h6l3 3h9v11H3ZM3 11h18" fill="currentColor" fill-opacity=".2"/>',
  editor: '<path d="M8 7l-5 5 5 5m8-10 5 5-5 5M14 4l-4 16"/>',
  docs: '<path d="M5 3h9l5 5v13H5zM14 3v5h5M9 12h6m-6 4h4"/>',
  t3: '<path d="M4 4h16v16H4zM4 9h16M8 12l3 2-3 2m6 0h2"/>',
  media: '<path d="M3 5h18v14H3zM4 18l6-6 3 3 3-3 5 5"/><circle cx="8" cy="9" r="1"/>',
  "image-editor": '<path d="M10 5H4v15h15v-6M8 16l1-4L18 3l3 3-9 9z"/>',
  "reel-editor": '<path d="M3 5h18v14H3zM3 10h18M7 5l-3 5m9-5-3 5m9-5-3 5M11 13v3l3-1.5z"/>',
  processes: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  settings: '<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
  "agent-vault": '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 4v3"/>',
  "agent-group": '<circle cx="9" cy="8" r="4"/><path d="M3 20a6 6 0 0 1 12 0m0-16a4 4 0 0 1 0 8m1 2q5 1 5 6"/>',
  "create-app": '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 12h10m-5-5v10"/>',
  store: '<path d="M5 8h14l2 13H3zM8 10V7a4 4 0 0 1 8 0v3"/>',
  integrations: '<path d="M10 7l2-2a5 5 0 0 1 7 7l-2 2M7 10l-2 2a5 5 0 0 0 7 7l2-2M9 15l6-6"/>',
  channels: '<path d="M4 7h4l10-4v15L8 14H4zM8 7v7l2 7H6l-2-7m17-6v5"/>',
  terminal: '<path d="M4 6l7 6-7 6m9 0h7"/>',
  workflows:
    '<circle cx="6" cy="6.5" r="2.4" fill="currentColor" fill-opacity="0.22"/>'
    + '<circle cx="18" cy="6.5" r="2.4" fill="currentColor" fill-opacity="0.22"/>'
    + '<circle cx="12" cy="17.5" r="2.4" fill="currentColor" fill-opacity="0.22"/>'
    + '<path d="M8.4 6.5h7.2M7.3 8.6l3.4 6.8M16.7 8.6l-3.4 6.8"/>',
  n8n: '<path d="M7 12h5V6h5m-5 6v6h5"/><circle cx="5" cy="12" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="19" cy="18" r="2"/>',
  organization:
    '<rect x="9.5" y="3.5" width="5" height="4" rx="1.2" fill="currentColor" fill-opacity="0.22"/>'
    + '<rect x="3.5" y="16" width="5" height="4" rx="1.2" fill="currentColor" fill-opacity="0.22"/>'
    + '<rect x="15.5" y="16" width="5" height="4" rx="1.2" fill="currentColor" fill-opacity="0.22"/>'
    + '<path d="M12 7.5v4.2M6 16v-2.2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2V16"/>',
  camoufox:
    '<circle cx="12" cy="12" r="8.2"/>'
    + '<polygon points="15.6,8.4 13.4,13.4 8.4,15.6 10.6,10.6" fill="currentColor" fill-opacity="0.28"/>'
    + '<circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>',
  "bot-desktops":
    '<rect x="3.5" y="4.5" width="17" height="12" rx="2.2" fill="currentColor" fill-opacity="0.16"/>'
    + '<path d="M9 19.5h6M12 16.5v3M7 8.5h10M7 11.8h6"/>',
  services:
    '<circle cx="12" cy="12" r="3.2" fill="currentColor" fill-opacity="0.22"/>'
    + '<circle cx="12" cy="12" r="7.2" stroke-dasharray="2.4 2.4"/>'
    + '<path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2"/>',
  packages:
    '<path d="M12 3.2L19.5 7.4v9.2L12 20.8 4.5 16.6V7.4L12 3.2z" fill="currentColor" fill-opacity="0.18"/>'
    + '<path d="M12 12v8.8M12 12L4.5 7.4M12 12l7.5-4.6M8.3 5.3l7.4 4.3"/>',
  apps:
    '<rect x="4" y="4" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24"/>'
    + '<rect x="13.5" y="4" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24"/>'
    + '<rect x="4" y="13.5" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24"/>'
    + '<rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24"/>',
  clipboard:
    '<rect x="5.5" y="5.5" width="13" height="15" rx="2.2" fill="currentColor" fill-opacity="0.16"/>'
    + '<rect x="9" y="3.3" width="6" height="3.4" rx="1.1" fill="currentColor" fill-opacity="0.32"/>'
    + '<path d="M9 11.5h6M9 15.2h4.2"/>',
  devices:
    '<rect x="3" y="5.5" width="12" height="9" rx="1.6" fill="currentColor" fill-opacity="0.18"/>'
    + '<path d="M5.5 17.5h7"/>'
    + '<rect x="15.5" y="8" width="5.5" height="10.5" rx="1.5" fill="currentColor" fill-opacity="0.26"/>',
  infra:
    '<path d="M7.2 14.5a3.8 3.8 0 0 1-.4-7.5A5 5 0 0 1 16.6 6.5a3.5 3.5 0 0 1-.2 8H7.2z" fill="currentColor" fill-opacity="0.2"/>'
    + '<rect x="5" y="16.5" width="14" height="3.6" rx="1.2" fill="currentColor" fill-opacity="0.24"/>'
    + '<circle cx="8" cy="18.3" r="0.7" fill="currentColor" stroke="none"/>',
  memory:
    '<circle cx="12" cy="5.5" r="2" fill="currentColor" fill-opacity="0.28"/>'
    + '<circle cx="5.8" cy="12" r="2" fill="currentColor" fill-opacity="0.28"/>'
    + '<circle cx="18.2" cy="12" r="2" fill="currentColor" fill-opacity="0.28"/>'
    + '<circle cx="12" cy="18.5" r="2" fill="currentColor" fill-opacity="0.28"/>'
    + '<circle cx="12" cy="12" r="2.2" fill="currentColor"/>'
    + '<path d="M12 7.5v2.3M12 14.2v2.3M7.8 12h2M14.2 12h2M7.3 10.6l3.3-3.5M16.7 10.6l-3.3-3.5"/>',
  pickers:
    '<path d="M12 3.8a8.2 8.2 0 1 0 0 16.4h1.1a2.1 2.1 0 0 0 1.4-3.6 1.7 1.7 0 0 1 1.2-2.9h1.4a3.1 3.1 0 0 0 3.1-3.1A7.6 7.6 0 0 0 12 3.8z" fill="currentColor" fill-opacity="0.18"/>'
    + '<circle cx="8.2" cy="10.2" r="1.1" fill="currentColor" stroke="none"/>'
    + '<circle cx="12" cy="8.2" r="1.1" fill="currentColor" stroke="none"/>'
    + '<circle cx="15.8" cy="10.2" r="1.1" fill="currentColor" stroke="none"/>',
  jellykit:
    '<rect x="3.5" y="4.5" width="7" height="7" rx="1.8" fill="currentColor" fill-opacity="0.22"/>'
    + '<rect x="13.5" y="4.5" width="7" height="7" rx="1.8"/>'
    + '<rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/>'
    + '<circle cx="17" cy="17" r="3.5" fill="currentColor" fill-opacity="0.26"/>',
  "jellykit-pdf":
    '<path d="M6 3.5h8.2L19 8.3V20.5H6z" fill="currentColor" fill-opacity="0.16"/>'
    + '<path d="M14 3.5V8.5H19M8.8 13.2h6.4M8.8 16.6h4.2"/>',
  "jellykit-images":
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2.4" fill="currentColor" fill-opacity="0.16"/>'
    + '<circle cx="8.8" cy="9.5" r="1.6" fill="currentColor" stroke="none"/>'
    + '<path d="M5 17.5l4.8-4.8 3.2 3.2 2.6-2.6 3.4 4.2"/>',
  "jellykit-video":
    '<rect x="3" y="6" width="12.5" height="12" rx="2.2" fill="currentColor" fill-opacity="0.18"/>'
    + '<path d="M15.5 10.2l5.5-3.2v10l-5.5-3.2z"/>',
  "jellykit-audio":
    '<path d="M4.5 13v-2M8 16V8M12 19V5M16 16V8M19.5 13v-2" stroke-width="2.1"/>',
  "jellykit-developer":
    '<path d="M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5M13.2 5.5l-2.4 13"/>',
};
export function appGlyphMarkup(app: string): string {
  return Object.hasOwn(APP_GLYPH, app) ? APP_GLYPH[app] : GENERIC_GLYPH;
}
