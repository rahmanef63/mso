# Alfa model selection and Rust shell request handling

Alfa checks model availability against the selected account before sending a
turn. The picker keeps account and model choices together, handles stale
responses, and preserves drafts when a window closes. The API continues to
enforce access on the server. Tests use synthetic account and transport data.

The Svelte changes also cover keyboard focus, window order, and the layout of
the conversation and settings views. Browser fixtures exercise the room and
model picker without connecting to a provider.

The Rust shell indexes static route declarations and reuses up to four idle
workers per listener. Each incoming request still goes through its own policy
and authorization checks. The route and host isolation tests cover that
boundary and the JavaScript backend remains available.
