/**
 * Pack orders in OpenLinker — the onboarding wizard and its status page (#3457)
 *
 * Eight steps (product master, sales documents, packers, shipping, what
 * changes, automations, who decides, turn on), then a status page. Implements the `data-state` / `data-source` vocabulary and the
 * `data-testid` values of `docs/plans/mockups/oms-onboarding-wizard.html`.
 *
 * ## The page resolves the platform; this feature never compares one (D19)
 *
 * The packing connection is identified by its `platformType`, and that
 * comparison lives in the PAGE (the #3060 sourcing-rules precedent). This
 * feature receives the resolved `packingConnection` and the literal it must
 * create one with, and chooses product masters by capability alone.
 * `__tests__/no-platform-type.test.ts` fails the build on a comparison here.
 *
 * ## Position is derived, not remembered
 *
 * Where the operator is comes from the server on every load: step 1 is done
 * when all its writes are in place, packing is on when the server's own
 * `sourcing` row says so. Nothing is kept in local storage. The one exception
 * is the step itself, kept in the URL (`?step=shipping`) so an operator who
 * leaves to connect a carrier comes back to the step they left (#3958). The loader waits
 * for those facts before mounting the flow, so the initial position is
 * computed once from settled data rather than jumping as queries resolve.
 *
 * `data-state` / `data-source` sit on this component's root rather than on
 * `<body>` as in the mockup; the E2E spec (#3458) reads the wizard root.
 *
 * @module features/oms-onboarding/components
 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { useIsAdmin, usePermission, useWriteAccess } from '../../../shared/auth/use-permission';
import { formatRelativeTime } from '../../../shared/format/format-relative-time';
import { Button, ErrorState, LoadingState, PageLayout, SetupStepper } from '@openlinker/ui';
import { WizardLayout } from '../../../shared/ui/wizard-layout';
import type { Connection } from '../../connections';
import { useWhoDecidesStatusQuery } from '../../fulfillment-authority';
import type { InventoryLocation } from '../../inventory';
import { useDemoMode } from '../../system';
import { usePackersQuery, type PackerSummary } from '../../users';
import { useConfirmProductMasterMutation } from '../hooks/use-confirm-product-master-mutation';
import { useFulfillmentSnapshotQuery } from '../hooks/use-fulfillment-snapshot-query';
import { useMainLocationQuery } from '../hooks/use-main-location-query';
import { useSetSetupStepSkippedMutation } from '../hooks/use-set-setup-step-skipped-mutation';
import { useSetupSteps } from '../hooks/use-setup-steps';
import { useWizardSteps } from '../hooks/use-wizard-steps';
import { SetupStepKeys, type SetupStepKey } from '../lib/setup-steps';
import { useSetAutoDispatchMutation, type SetAutoDispatchInput } from '../hooks/use-set-auto-dispatch-mutation';
import { useSetPackingMutation } from '../hooks/use-set-packing-mutation';
import { useStockLocatedProgress } from '../hooks/use-stock-located-progress';
import { readAutoDispatch } from '../lib/config-merge';
import { useOmsOnboardingCopy } from '../hooks/use-oms-onboarding-copy';
import { useNumberFormat } from '../../../shared/i18n';
import { FIRST_ORDER_POLL_MS, STATUS_POLL_MS } from '../lib/oms-onboarding.constants';
import {
  deriveDataState,
  findConflictingMasters,
  initialPosition,
  isPackingLive,
  isPackingPaused,
  isStep1Done,
  readSourcingStanding,
  resolveDataSource,
  SETUP_STEP_NUMBERS,
  TOTAL_STEPS,
  TURN_ON_STEP,
  WIZARD_STEP_PARAM,
  WIZARD_STEPS,
  wizardStepFromKey,
  wizardStepKey,
  type OnboardingView,
  type SourcingStanding,
} from '../lib/onboarding-state';
import { selectProductMasters } from '../lib/product-masters';
import {
  selectCarriers,
  selectOrderSources,
  summariseShippingCoverage,
  type ShippingCoverageMap,
  type SourceShippingCoverage,
} from '../lib/shipping-coverage';
import { AutomaticLabelsSection, readAutoDispatchTrigger } from '../../auto-dispatch';
import { FirstOrderPanel } from './first-order-panel';
import { PackingStatus } from './packing-status';
import { ShippingCoverageProbes } from './shipping-coverage-probe';
import { StepPackers } from './step-packers';
import { StepSalesDocuments } from './step-sales-documents';
import { StepShipping } from './step-shipping';
import { StepSetupPage } from './step-setup-page';
import { StepProductMaster } from './step-product-master';
import { StepTurnOn } from './step-turn-on';
import { StepWhatChanges } from './step-what-changes';
import { StopPackingDialog } from './stop-packing-dialog';

export interface OmsOnboardingProps {
  /** Every connection, as the page read them. */
  readonly connections: readonly Connection[];
  /** The OpenLinker packing connection, resolved by the page, or `null`. */
  readonly packingConnection: Connection | null;
  /** The platform literal to create the packing connection with. Never compared here. */
  readonly omsPlatformType: string;
}


function setupStepKeyAt(step: number): SetupStepKey {
  return SetupStepKeys.find((key) => SETUP_STEP_NUMBERS[key] === step) ?? 'whoDecides';
}

function joinNames(masters: readonly Connection[], and: string): string {
  return masters.map((master) => master.name).join(and);
}

function Shell({ inWizard, children }: { inWizard: boolean; children: ReactElement }): ReactElement {
  const COPY = useOmsOnboardingCopy();
  return (
    <PageLayout
      eyebrow={COPY.page.eyebrow}
      title={inWizard ? COPY.page.wizardTitle : COPY.page.statusTitle}
      description={inWizard ? COPY.page.wizardDescription : COPY.page.statusDescription}
      backTo={{ to: '/connections/new', label: COPY.page.backToConnections }}
    >
      {children}
    </PageLayout>
  );
}

export function OmsOnboarding(props: OmsOnboardingProps): ReactElement {
  const COPY = useOmsOnboardingCopy();
  const mainLocationQuery = useMainLocationQuery();
  const whoDecidesQuery = useWhoDecidesStatusQuery();
  const packersQuery = usePackersQuery();

  if (mainLocationQuery.isLoading || whoDecidesQuery.isLoading) {
    return (
      <Shell inWizard>
        <LoadingState title={COPY.page.loadingTitle} message={COPY.page.loadingMessage} />
      </Shell>
    );
  }

  // Only a first read that failed: a background refetch that fails keeps the
  // page, or a form with unsaved edits on it would unmount.
  if (mainLocationQuery.error && mainLocationQuery.data === undefined) {
    return (
      <Shell inWizard>
        <ErrorState
          title={COPY.page.errorTitle}
          message={COPY.page.errorMessage}
          action={
            <Button tone="secondary" onClick={() => void mainLocationQuery.refetch()}>
              {COPY.page.retry}
            </Button>
          }
        />
      </Shell>
    );
  }

  const packingId = props.packingConnection?.id ?? null;
  // The who-decides read degrading (error or unreadable payload) is not a
  // reason to refuse the page: the standing falls back to `unknown`, and the
  // live answer to the config's own claim.
  const sourcingRow = whoDecidesQuery.data?.rows.find((row) => row.question === 'sourcing');

  return (
    <OnboardingFlow
      {...props}
      mainLocation={mainLocationQuery.data ?? null}
      standing={readSourcingStanding(sourcingRow, packingId)}
      // A role that cannot read the roster (it is admin + operator) simply
      // sees no packers; the step still works for the admin who can add them.
      packers={packersQuery.data?.packers ?? []}
    />
  );
}

interface OnboardingFlowProps extends OmsOnboardingProps {
  readonly mainLocation: InventoryLocation | null;
  readonly standing: SourcingStanding;
  readonly packers: readonly PackerSummary[];
}

function OnboardingFlow(props: OnboardingFlowProps): ReactElement {
  const COPY = useOmsOnboardingCopy();
  const numberFormat = useNumberFormat();
  const wizardSteps = useWizardSteps();
  const { packingConnection, mainLocation, standing, packers } = props;

  const { eligible: masters, partial } = useMemo(
    () =>
      selectProductMasters(
        props.connections.filter((connection) => connection.id !== packingConnection?.id)
      ),
    [props.connections, packingConnection?.id]
  );

  const step1Done = isStep1Done({ masters, packingConnection, mainLocation });
  const live = isPackingLive(standing, packingConnection);
  const paused = isPackingPaused(packingConnection, live);
  const conflicting = findConflictingMasters(masters, mainLocation);

  const [searchParams, setSearchParams] = useSearchParams();
  const [position] = useState(() =>
    initialPosition(live, paused, step1Done, wizardStepFromKey(searchParams.get(WIZARD_STEP_PARAM)))
  );
  const [view, setView] = useState<OnboardingView>(position.view);
  const [step, setStep] = useState(position.step);
  const [maxReached, setMaxReached] = useState(position.step);
  // The steps the operator has actually been shown. A tick means they went
  // through it, so data that already makes a step "done" must not tick it
  // before they get there.
  const [visited, setVisited] = useState<ReadonlySet<number>>(() => new Set([position.step]));
  const [completed, setCompleted] = useState<ReadonlySet<number>>(() => new Set());
  const [acknowledged, setAcknowledged] = useState(false);
  const [turnedOnAt, setTurnedOnAt] = useState<string | null>(null);
  const [stopOpen, setStopOpen] = useState(false);

  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const isAdmin = useIsAdmin();
  // The refusals and the preview answer admin and operator, the roles that hold
  // `shipments:write`; an operator does not hold `connections:write`.
  const canReadLabelReports = usePermission('shipments:write');
  // Paired with the role: `POST /users` and the location bootstrap are
  // `@Roles('admin')` while `connections:write` is also an operator's.
  const canWrite = write.canWrite && isAdmin;

  const confirm = useConfirmProductMasterMutation();
  const setPacking = useSetPackingMutation();
  const setAutoDispatch = useSetAutoDispatchMutation();
  const setStepSkipped = useSetSetupStepSkippedMutation();
  // Admin-only: the document-routing read behind one of the steps is.
  const setup = useSetupSteps(canWrite, packingConnection, props.connections);
  const progress = useStockLocatedProgress(step1Done && mainLocation !== null ? mainLocation.id : null);

  const snapshotQuery = useFulfillmentSnapshotQuery({
    enabled: view !== 'wizard',
    refetchIntervalMs: view === 'waiting' ? FIRST_ORDER_POLL_MS : view === 'status' ? STATUS_POLL_MS : false,
  });
  const snapshot = snapshotQuery.data ?? { total: 0, newest: null };

  const arrivedTask =
    turnedOnAt !== null && snapshot.newest !== null && snapshot.newest.createdAt >= turnedOnAt
      ? snapshot.newest
      : null;

  useEffect(() => {
    if (view === 'waiting' && arrivedTask !== null) setView('first');
  }, [view, arrivedTask]);

  // Replace, not push: moving between steps is not navigation the browser's
  // Back should replay, and leaving the wizard drops the parameter so a later
  // visit lands where the server says the setup is.
  useEffect(() => {
    const wanted = view === 'wizard' ? wizardStepKey(step) : null;
    if (searchParams.get(WIZARD_STEP_PARAM) === wanted) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (wanted === null) next.delete(WIZARD_STEP_PARAM);
        else next.set(WIZARD_STEP_PARAM, wanted);
        return next;
      },
      { replace: true }
    );
  }, [view, step, searchParams, setSearchParams]);

  const orderSources = useMemo(
    () => selectOrderSources(props.connections, packingConnection?.id ?? null),
    [props.connections, packingConnection?.id]
  );
  const orderSourceIds = useMemo(() => orderSources.map((source) => source.id), [orderSources]);
  const hasCarrier = selectCarriers(props.connections).length > 0;
  const activeConnectionIds = useMemo(
    () => new Set(props.connections.filter((connection) => connection.status === 'active').map((c) => c.id)),
    [props.connections]
  );
  const [shippingCoverage, setShippingCoverage] = useState<ShippingCoverageMap>({});
  const reportCoverage = useCallback((sourceId: string, next: SourceShippingCoverage): void => {
    setShippingCoverage((previous) => {
      const current = previous[sourceId];
      if (
        current !== undefined &&
        current.status === next.status &&
        current.withCarrier === next.withCarrier &&
        current.total === next.total
      ) {
        return previous;
      }
      return { ...previous, [sourceId]: next };
    });
  }, []);
  const shippingTotals = summariseShippingCoverage(orderSourceIds, shippingCoverage);
  const savedAutoDispatch = readAutoDispatch(packingConnection?.config);
  const buysOnClose = readAutoDispatchTrigger(packingConnection?.config) === 'on-parcel-closed';
  // Done from what is saved, not from a visit: a carrier chosen on a
  // connection's mapping page, or labels set up before, already answers it.
  const shippingDone = shippingTotals.withCarrier > 0 || savedAutoDispatch !== null;

  const masterNames = joinNames(masters, COPY.and);
  const offMasterNames = masters.length > 1 ? COPY.yourProductMasters : masterNames;
  const packerNames = packers.length > 0 ? packers.map((packer) => packer.username).join(', ') : null;
  const stockDetail = COPY.step1.progressCount(
    numberFormat.format(progress.located),
    numberFormat.format(progress.total)
  );

  const goToStep = (next: number): void => {
    setStep(next);
    setVisited((previous) => new Set(previous).add(next));
    setMaxReached((reached) => Math.max(reached, next));
    setView('wizard');
  };

  const saveAutoDispatch = (input: SetAutoDispatchInput): void => {
    setAutoDispatch.reset();
    setAutoDispatch.mutate(input, { onSuccess: () => completeStep(WIZARD_STEPS.shipping) });
  };

  const completeStep = (done: number): void => {
    setCompleted((previous) => new Set(previous).add(done - 1));
    goToStep(Math.min(TOTAL_STEPS, done + 1));
  };

  const turnOn = (nextView: OnboardingView): void => {
    if (packingConnection === null) return;
    setPacking.reset();
    setPacking.mutate(
      { packingConnectionId: packingConnection.id, enabled: true },
      {
        onSuccess: () => {
          setTurnedOnAt(new Date().toISOString());
          setCompleted((previous) => new Set(previous).add(TURN_ON_STEP - 1));
          setView(nextView);
        },
      }
    );
  };

  const stop = (): void => {
    if (packingConnection === null) return;
    setPacking.reset();
    setPacking.mutate(
      { packingConnectionId: packingConnection.id, enabled: false },
      {
        onSuccess: () => {
          setStopOpen(false);
          setTurnedOnAt(null);
          setView('status');
        },
      }
    );
  };

  const dataState = deriveDataState({
    view,
    // The status page reads the SERVER's answer; right after a successful
    // toggle it is refetching, so the mutation's own outcome stands in.
    live: setPacking.isSuccess ? setPacking.variables.enabled : live,
    step,
    masterCount: masters.length,
    step1Done,
    stockComplete: progress.complete,
    packerCount: packers.length,
  });
  const liveNow = dataState === 'status-on' || view === 'waiting' || view === 'first';

  const inWizard = view === 'wizard';
  const completedSteps = new Set(completed);
  if (step1Done) completedSteps.add(0);
  // Packing that is on has been through the steps it is made of.
  if (live) {
    for (const step of [WIZARD_STEPS.productMaster, WIZARD_STEPS.packers, WIZARD_STEPS.whatChanges, TURN_ON_STEP]) {
      completedSteps.add(step - 1);
    }
  }
  if (shippingDone) completedSteps.add(WIZARD_STEPS.shipping - 1);
  for (const key of SetupStepKeys) {
    const state = setup?.states[key];
    // Both, one step at a time: the decision is made AND the operator has
    // been to this very step.
    if (visited.has(SETUP_STEP_NUMBERS[key]) && (state === 'done' || state === 'skipped')) completedSteps.add(SETUP_STEP_NUMBERS[key] - 1);
  }

  const body = inWizard ? (
    <WizardLayout
      stepperPlacement="side"
      stepper={
        <SetupStepper
          steps={wizardSteps.map((s) => s.title)}
          currentStep={step - 1}
          completedSteps={completedSteps}
          // Packing that is already on lets the operator move between the setup
          // steps; "Turn it on" itself is behind them.
          maxReachedStep={
            live
              ? SETUP_STEP_NUMBERS.whoDecides - 1
              : Math.max(maxReached, step1Done && shippingDone ? WIZARD_STEPS.shipping : 0) - 1
          }
          onSelectStep={(index) => goToStep(index + 1)}
          testId="wizard-stepper"
          orientation="vertical"
          stepMeta={wizardSteps.map((s) => s.meta)}
        />
      }
    >
      {step === 1 ? (
        <StepProductMaster
          masters={masters}
          partial={partial}
          conflicting={conflicting}
          mainLocation={mainLocation}
          done={step1Done}
          progress={progress}
          masterNames={masterNames}
          canWrite={canWrite}
          demoReadOnly={write.demoReadOnly}
          confirming={confirm.isPending}
          confirmError={confirm.error}
          onConfirm={() => {
            confirm.reset();
            confirm.mutate({
              packingConnection,
              omsPlatformType: props.omsPlatformType,
              masters,
            });
          }}
          onContinue={() => completeStep(WIZARD_STEPS.productMaster)}
        />
      ) : step === WIZARD_STEPS.salesDocuments ? (
        <StepSalesDocuments
          connections={props.connections}
          skipped={setup?.states.salesDocuments === 'skipped'}
          canWrite={canWrite && packingConnection !== null}
          demoReadOnly={write.demoReadOnly}
          saving={setStepSkipped.isPending}
          onBack={() => goToStep(WIZARD_STEPS.productMaster)}
          onContinue={() => completeStep(WIZARD_STEPS.salesDocuments)}
          onSetSkipped={(skipped) => {
            if (packingConnection === null) return;
            setStepSkipped.mutate({ packingConnectionId: packingConnection.id, step: 'salesDocuments', skipped });
          }}
        />
      ) : step === WIZARD_STEPS.packers ? (
        <StepPackers
          packers={packers}
          canWrite={canWrite}
          demoReadOnly={write.demoReadOnly}
          onBack={() => goToStep(WIZARD_STEPS.salesDocuments)}
          onContinue={() => completeStep(WIZARD_STEPS.packers)}
        />
      ) : step === WIZARD_STEPS.shipping ? (
        <StepShipping
          sources={orderSources}
          hasCarrier={hasCarrier}
          coverage={shippingCoverage}
          saved={savedAutoDispatch}
          buysOnClose={buysOnClose}
          canWrite={canWrite && packingConnection !== null}
          demoReadOnly={write.demoReadOnly}
          saving={setAutoDispatch.isPending}
          saveError={setAutoDispatch.error}
          onBack={() => goToStep(WIZARD_STEPS.packers)}
          onContinue={() => completeStep(WIZARD_STEPS.shipping)}
          onSave={(settings) => {
            if (packingConnection === null) return;
            saveAutoDispatch({ kind: 'save', packingConnectionId: packingConnection.id, settings });
          }}
          onTurnOff={() => {
            if (packingConnection === null) return;
            saveAutoDispatch({ kind: 'setEnabled', packingConnectionId: packingConnection.id, enabled: false });
          }}
        />
      ) : step === WIZARD_STEPS.whatChanges ? (
        <StepWhatChanges
          masterCount={masters.length}
          masterNames={masterNames}
          acknowledged={acknowledged}
          onAcknowledge={setAcknowledged}
          onBack={() => goToStep(WIZARD_STEPS.shipping)}
          onContinue={() => completeStep(WIZARD_STEPS.whatChanges)}
        />
      ) : step >= WIZARD_STEPS.automations && step < TURN_ON_STEP ? (
        <StepSetupPage
          step={step}
          stepKey={setupStepKeyAt(step)}
          state={setup?.states[setupStepKeyAt(step)] ?? null}
          last={live && step === SETUP_STEP_NUMBERS.whoDecides}
          canWrite={canWrite && packingConnection !== null}
          demoReadOnly={write.demoReadOnly}
          saving={setStepSkipped.isPending}
          onBack={() => goToStep(step - 1)}
          // Finishing right after turning packing on leads to the first-order wait;
          // coming back later to a setup that was already live goes to its status.
          onContinue={() =>
            live && step === SETUP_STEP_NUMBERS.whoDecides ? setView('status') : completeStep(step)
          }
          onSetSkipped={(skipped) => {
            if (packingConnection === null) return;
            setStepSkipped.mutate({
              packingConnectionId: packingConnection.id,
              step: setupStepKeyAt(step),
              skipped,
            });
          }}
        />
      ) : (
        <StepTurnOn
          masterCount={masters.length}
          masterNames={masterNames}
          stockDetail={stockDetail}
          stockComplete={progress.complete}
          packerNames={packerNames}
          setup={setup}
          otherSystemDecides={standing === 'other'}
          canWrite={canWrite && step1Done && packingConnection !== null}
          demoReadOnly={write.demoReadOnly}
          turningOn={setPacking.isPending}
          turnOnError={setPacking.error}
          onGoToStep={goToStep}
          onTurnOn={() => turnOn('waiting')}
        />
      )}
    </WizardLayout>
  ) : view === 'waiting' || view === 'first' ? (
    <div className="oms-onboarding__stack">
      <div className="oms-onboarding__banner" data-testid="packing-status-banner" data-live="true">
        <div>
          <p className="oms-onboarding__banner-title">
            <span className="oms-onboarding__pulse" aria-hidden="true" />
            {COPY.status.onTitle}
          </p>
          <p className="oms-onboarding__banner-body">{COPY.status.onBodyWaiting}</p>
        </div>
        <Link className="button button--primary" to="/fulfillment" data-testid="link-open-fulfilment">
          {COPY.status.openFulfilment}
        </Link>
      </div>
      <FirstOrderPanel
        arrivedTask={view === 'first' ? arrivedTask ?? snapshot.newest : null}
        masterNames={masterNames}
        onGoToStatus={() => setView('status')}
      />
    </div>
  ) : (
    <>
      <PackingStatus
        live={liveNow}
        bannerDetail={COPY.status.onBody(
          snapshot.total,
          snapshot.newest === null ? null : formatRelativeTime(snapshot.newest.createdAt)
        )}
        offMasterNames={offMasterNames}
        masterCount={masters.length}
        masterNames={masterNames}
        firstMasterId={masters[0]?.id ?? null}
        stockDetail={COPY.status.stockFrom(
          numberFormat.format(progress.located),
          numberFormat.format(progress.total),
          masterNames
        )}
        stockComplete={progress.complete}
        packerNames={packerNames}
        packers={packers}
        setup={setup}
        onSetStepSkipped={(step, skipped) => {
          if (packingConnection === null) return;
          setStepSkipped.mutate({ packingConnectionId: packingConnection.id, step, skipped });
        }}
        settingStep={setStepSkipped.isPending}
        canAddPackers={canWrite}
        canWrite={canWrite && packingConnection !== null}
        writeVisible={write.visible}
        demoReadOnly={write.demoReadOnly}
        toggling={setPacking.isPending}
        toggleError={stopOpen ? null : setPacking.error}
        onAskStop={() => {
          setPacking.reset();
          setStopOpen(true);
        }}
        onStartAgain={() => turnOn('status')}
        shipping={
          isAdmin
            ? {
                totals: shippingTotals,
                autoDispatchOn: savedAutoDispatch?.enabled === true,
                buysOnClose,
                busy: setAutoDispatch.isPending,
                error: setAutoDispatch.error,
                onChange: (): void => {
                  setAutoDispatch.reset();
                  goToStep(WIZARD_STEPS.shipping);
                },
                onStop: async (): Promise<void> => {
                  if (packingConnection === null) return;
                  setAutoDispatch.reset();
                  await setAutoDispatch.mutateAsync({
                    kind: 'setEnabled',
                    packingConnectionId: packingConnection.id,
                    enabled: false,
                  });
                },
              }
            : null
        }
        afterSetup={
          packingConnection === null ? null : (
            <AutomaticLabelsSection
              connectionId={packingConnection.id}
              canWrite={canWrite}
              writeVisible={write.visible}
              demoReadOnly={write.demoReadOnly}
              settingsReadable={isAdmin || write.demoReadOnly}
              reportsReadable={canReadLabelReports}
              onOpenShippingStep={() => goToStep(WIZARD_STEPS.shipping)}
            />
          )
        }
        onContinueSetup={() => {
          const next = setup?.left[0];
          goToStep(next === undefined ? SETUP_STEP_NUMBERS.salesDocuments : SETUP_STEP_NUMBERS[next]);
        }}
      />
      <StopPackingDialog
        open={stopOpen}
        masterNames={offMasterNames}
        parcelsOnFulfilment={snapshot.total}
        stopping={setPacking.isPending}
        onOpenChange={setStopOpen}
        onConfirm={stop}
      />
    </>
  );

  return (
    <Shell inWizard={inWizard}>
      <div
        className="oms-onboarding"
        data-testid="oms-onboarding"
        data-state={dataState}
        data-source={resolveDataSource(masters)}
      >
        {/* Admin-only reads (the routing rules are), and only once the
            packing connection exists: before step 1 nothing can be routed. */}
        {isAdmin && packingConnection !== null ? (
          <ShippingCoverageProbes
            sourceConnectionIds={orderSourceIds}
            activeConnectionIds={activeConnectionIds}
            onReport={reportCoverage}
          />
        ) : null}
        {body}
      </div>
    </Shell>
  );
}
