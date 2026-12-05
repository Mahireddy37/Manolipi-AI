# MindFlow AI backend (assistant)

Zero-dependency Node service (`node:http`) that holds the LLM key and answers questions from the signed-in user's own
Supabase rows. Frontend -> `VITE_API_BASE_URL` (default `http://localhost:8000`).

```
npm --prefix backend run migrate   # once: adds ai_conversations + ai_messages.conversation_id/meta (additive)
npm --prefix backend run start     # reads ../.env
npm --prefix backend test          # 35 tests: isolation, injection, proposals, provider failures, rate limits
npm --prefix backend run smoke     # live check of the configured LLM with synthetic records
```

Configuration is env-only (see `.env.example`): `LLM_PROVIDER` (`openai` = any OpenAI-compatible API such as
OpenRouter/Gemini/Groq, or `anthropic`), `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, limits. The service-role key is never read.

Request flow: verify the Supabase JWT (identity only ever comes from it) -> check `ai_enabled` + consent -> persist the
question -> intent-based retrieval with fixed parameterised queries under the user's JWT (RLS) -> LLM (streamed) ->
validate citations against retrieved records, strict-schema proposals, leak check -> persist answer.
Writes happen only via `POST /api/ai/proposals/:id/confirm` (existing `confirm_ai_proposal` SQL function).

The browser keeps notes/tasks locally, so `frontend/src/lib/workspaceSync.ts` mirrors them to Supabase (debounced,
under the user's own session) for the backend to retrieve.
