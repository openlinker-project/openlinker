import { InvalidConnectionConfigException } from '@openlinker/core/integrations';

import { OmsConnectionConfigShapeValidatorAdapter } from './oms-connection-config-shape-validator.adapter';

describe('OmsConnectionConfigShapeValidatorAdapter', () => {
  const validator = new OmsConnectionConfigShapeValidatorAdapter('OpenLinker OMS');

  it('should pass a config with no packPolicy (every existing OMS connection)', async () => {
    await expect(validator.validate({ autoDispatch: { enabled: true } })).resolves.toBeUndefined();
  });

  it('should pass a valid packPolicy and ignore other keys', async () => {
    await expect(
      validator.validate({
        other: 1,
        packPolicy: { doneCheck: 'none', afterDone: 'stay', shelf: 'hold' },
      }),
    ).resolves.toBeUndefined();
  });

  it('should refuse an unknown value naming config.packPolicy.<field>', async () => {
    const error = await validator
      .validate({ packPolicy: { afterDone: 'whenever' } })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidConnectionConfigException);
    expect(JSON.stringify((error as InvalidConnectionConfigException).errors)).toContain(
      'config.packPolicy.afterDone',
    );
  });

  it('should refuse a non-object packPolicy and an unknown sub-key', async () => {
    await expect(validator.validate({ packPolicy: 3 })).rejects.toBeInstanceOf(
      InvalidConnectionConfigException,
    );
    await expect(validator.validate({ packPolicy: { x: 'y' } })).rejects.toBeInstanceOf(
      InvalidConnectionConfigException,
    );
  });
});
