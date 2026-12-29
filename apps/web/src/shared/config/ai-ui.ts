/**
 * AI UI flag (#4549)
 *
 * Gates every operator surface of the AI assistant: the AI sidebar group and
 * its routes (prompt templates, provider settings), every "Suggest with AI"
 * button and the "Generate ... with AI" toggles in the publish wizards.
 *
 * Off by default until the assistant launches. The API behind those surfaces
 * stays registered; only the UI is withheld, and with the toggles hidden the UI
 * never asks the worker to generate a description.
 *
 * Build-time, like every `VITE_*` input: changing it needs a rebuild. Read on
 * every call rather than captured at module load so a test can stub the env.
 *
 * @module shared/config
 * @see oms-routing-ui.ts - the same shape for the OMS routing UI (#3634)
 */

/** Only the literal `'true'` enables it, so a typo fails closed. */
export function resolveAiUiEnabled(raw: string | undefined): boolean {
  return raw === 'true';
}

export function isAiUiEnabled(): boolean {
  return resolveAiUiEnabled(
    (import.meta.env as Record<string, string | undefined>).VITE_OL_AI_UI_ENABLED
  );
}
