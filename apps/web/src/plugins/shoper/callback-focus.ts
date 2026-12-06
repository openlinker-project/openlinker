/**
 * Route state that asks the Shoper edit form to open the callback URL fold and
 * focus its input. Sent by the "Go to the field" action of the webhook-setup
 * error toast (#4451); kept in its own module so the actions row does not pull
 * in the whole structured section.
 *
 * @module plugins/shoper
 */
export const SHOPER_CALLBACK_FOCUS_STATE = { focusField: 'openlinkerCallbackBaseUrl' } as const;
