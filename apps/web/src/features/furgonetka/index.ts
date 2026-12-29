/**
 * Furgonetka - public surface
 *
 * Public barrel for the Furgonetka feature (#4501): the API namespace the
 * plugin registers and the two OAuth hooks its setup and callback pages use.
 * The pages themselves live in `plugins/furgonetka`.
 */
export type {
  FurgonetkaApi,
  FurgonetkaCallbackResponse,
  FurgonetkaEnvironment,
  StartFurgonetkaOAuthInput,
} from './api/furgonetka.api';
export { FURGONETKA_ENVIRONMENT_VALUES, createFurgonetkaApi } from './api/furgonetka.api';
export { useStartFurgonetkaOAuthMutation } from './hooks/use-start-furgonetka-oauth-mutation';
export {
  useHandleFurgonetkaCallback,
  type FurgonetkaCallbackState,
} from './hooks/use-handle-furgonetka-callback';
