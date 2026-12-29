# Development document analysis

Use DOCUMENT_AI_PROVIDER=openai and DOCUMENT_AI_OPENAI_ONLY=true together.
Configure the model in the existing OpenAI quota pool, supply the same group
for document analysis and keep OPENAI_API_KEY outside version control.
The legacy SDK and one-off DEV script are disabled in this mode. No fallback.
Retries check credentials for the selected provider. A frozen job from a
different model/provider/group still requires review and is not rebilled.
Load the local agent bundle with documentAnalysisProtocolVersion 2 before
turning on processing. No schema or cloud changes are required.

Focused offline verification: five Jest suites (120 tests) for retries,
capacity, OpenAI provider, worker and execution. Verified the local profile
and loaded the actual bundle without sending a document.
