import { ComplaintRefusedByChannelError, ComplaintRefusedError } from '../../../domain/exceptions/complaint-refused.error';
import type { ReturnRecord } from '../../../domain/entities/return-record.entity';
import type { ReturnRepositoryPort } from '../../../domain/ports/return-repository.port';
import { ReturnComplaintService } from '../return-complaint.service';

function complaint(overrides: Partial<ReturnRecord> = {}): ReturnRecord {
  return {
    id: 'ol_return_1',
    sourceConnectionId: 'conn-allegro',
    externalReturnId: 'issue:c-1',
    internalOrderId: 'ol_order_1',
    origin: 'source_ingested',
    kind: 'complaint',
    complaint: {
      deadlineAt: null,
      deadlineEffect: 'deemed-accepted',
      customerWants: 'repair',
      itemReturn: null,
      itemReturnAt: null,
      decision: null,
      decisionAt: null,
      decisionMessage: null,
    },
    ...overrides,
  } as ReturnRecord;
}

function setup(record: ReturnRecord, responder: Record<string, jest.Mock> | null) {
  const repository = {
    findById: jest.fn().mockResolvedValue(record),
    recordComplaintItemReturn: jest.fn().mockResolvedValue(true),
    claimComplaintDecision: jest.fn().mockResolvedValue(true),
    releaseComplaintDecision: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<ReturnRepositoryPort>;
  const integrations = {
    getCapabilityAdapter: jest.fn().mockResolvedValue({ complaintRejectReasons: ['REJECTED_OTHER'], ...responder }),
  };
  const service = new ReturnComplaintService(repository, integrations as never);
  return { service, repository, integrations };
}

describe('ReturnComplaintService (#4624 E4)', () => {
  it('should send the decision to the channel and keep it', async () => {
    const decideComplaint = jest.fn().mockResolvedValue(undefined);
    const { service, repository } = setup(complaint(), { answerComplaintItemReturn: jest.fn(), decideComplaint });
    await service.decide({ returnId: 'ol_return_1', decision: 'repair', message: 'Naprawimy' });
    expect(decideComplaint).toHaveBeenCalledWith({ externalReturnId: 'issue:c-1', decision: 'repair', message: 'Naprawimy' });
    expect(repository.releaseComplaintDecision).not.toHaveBeenCalled();
  });

  it("should give the decision back when the channel refuses, carrying the channel's words", async () => {
    const decideComplaint = jest.fn().mockRejectedValue(new ComplaintRefusedByChannelError('Termin minął'));
    const { service, repository } = setup(complaint(), { answerComplaintItemReturn: jest.fn(), decideComplaint });
    await expect(service.decide({ returnId: 'ol_return_1', decision: 'repair', message: 'x' })).rejects.toMatchObject({
      reason: 'channel-refused',
      channelMessage: 'Termin minął',
    });
    expect(repository.releaseComplaintDecision).toHaveBeenCalled();
  });

  it('should keep the decision and report it in doubt when the channel call times out', async () => {
    const decideComplaint = jest.fn().mockRejectedValue(new Error('socket hang up'));
    const { service, repository } = setup(complaint(), { answerComplaintItemReturn: jest.fn(), decideComplaint });
    await expect(service.decide({ returnId: 'ol_return_1', decision: 'repair', message: 'x' })).rejects.toMatchObject({
      reason: 'channel-in-doubt',
      channelMessage: null,
    });
    expect(repository.releaseComplaintDecision).not.toHaveBeenCalled();
  });

  it('should give the decision back when the channel cannot be asked at all', async () => {
    const { service, repository, integrations } = setup(complaint(), null);
    integrations.getCapabilityAdapter.mockRejectedValue(new Error('connection disabled'));
    await expect(service.decide({ returnId: 'ol_return_1', decision: 'repair', message: 'x' })).rejects.toMatchObject({
      reason: 'channel-unsupported',
    });
    expect(repository.releaseComplaintDecision).toHaveBeenCalled();
  });

  it('should refuse a second decision without calling the channel', async () => {
    const decideComplaint = jest.fn();
    const { service, repository } = setup(complaint(), { answerComplaintItemReturn: jest.fn(), decideComplaint });
    repository.claimComplaintDecision.mockResolvedValue(false);
    await expect(service.decide({ returnId: 'ol_return_1', decision: 'reject', message: 'x' })).rejects.toBeInstanceOf(
      ComplaintRefusedError,
    );
    expect(decideComplaint).not.toHaveBeenCalled();
  });

  it('should record an operator complaint without any channel', async () => {
    const { service, integrations } = setup(complaint({ origin: 'operator_authored', externalReturnId: null }), null);
    await service.answerItemReturn({ returnId: 'ol_return_1', itemReturn: 'not_required', message: 'Zostaw' });
    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
  });

  it('should refuse a partial refund with no amount, and a plain return', async () => {
    const { service } = setup(complaint(), { answerComplaintItemReturn: jest.fn(), decideComplaint: jest.fn() });
    await expect(
      service.decide({ returnId: 'ol_return_1', decision: 'partial_refund', message: 'x' }),
    ).rejects.toMatchObject({ reason: 'partial-refund-amount-required' });
    const plain = setup(complaint({ kind: 'return' }), null);
    await expect(plain.service.decide({ returnId: 'ol_return_1', decision: 'refund', message: 'x' })).rejects.toMatchObject({
      reason: 'not-a-complaint',
    });
  });

  describe('rejectReasonChoices (#4695)', () => {
    const answers = { answerComplaintItemReturn: jest.fn(), decideComplaint: jest.fn() };

    it("should give the channel's reasons with their labels", async () => {
      const choices = [{ code: 'NO_DEFECT', label: 'Brak wady' }];
      const { service } = setup(complaint(), {
        ...answers,
        listComplaintRejectReasons: jest.fn().mockResolvedValue(choices),
      });
      await expect(service.rejectReasonChoices('ol_return_1')).resolves.toEqual(choices);
    });

    it('should offer no choice when the channel has none, or cannot be read', async () => {
      await expect(
        setup(complaint(), answers).service.rejectReasonChoices('ol_return_1'),
      ).resolves.toEqual([]);
      const { service } = setup(complaint(), {
        ...answers,
        listComplaintRejectReasons: jest.fn().mockRejectedValue(new Error('timeout')),
      });
      await expect(service.rejectReasonChoices('ol_return_1')).resolves.toEqual([]);
    });
  });
});
