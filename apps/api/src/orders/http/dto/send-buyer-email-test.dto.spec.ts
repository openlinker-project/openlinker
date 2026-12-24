import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SendBuyerEmailTestDto } from './send-buyer-email-test.dto';

const errorsFor = async (senders: unknown): Promise<string[]> => {
  const dto = plainToInstance(SendBuyerEmailTestDto, {
    to: 'me@shop.example',
    subject: 'S',
    body: 'B',
    senders,
  });
  return (await validate(dto)).map((error) => error.property);
};

describe('SendBuyerEmailTestDto senders (#4472)', () => {
  it('should accept mailbox ids and none', async () => {
    expect(
      await errorsFor({ 'conn-1': '6f1c2a4e-1b7d-4c3e-9a5f-2d8e0b7c6a11', 'conn-2': 'none' })
    ).not.toContain('senders');
  });

  it.each([[{ 'conn-1': 123 }], [{ 'conn-1': { nested: true } }], [{ 'conn-1': 'not-a-mailbox' }]])(
    'should refuse %j',
    async (senders) => {
      expect(await errorsFor(senders)).toContain('senders');
    }
  );
});
