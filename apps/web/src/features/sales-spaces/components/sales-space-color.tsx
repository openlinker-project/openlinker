/**
 * Sales space Color
 *
 * Picks the colour a sales space's connections are marked with: one of the ready-made
 * ones, or any other. The chip above shows it as the orders list will.
 *
 * @module features/sales-spaces/components
 */
import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
} from 'react';
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import {
  SALES_SPACE_PRESETS,
  salesSpaceColorVars,
  fromHsv,
  inkOn,
  looksAlike,
  readHex,
  toHsv,
} from '../../connections';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import { cx, Tick } from './bits';
import { useSalesSpacesPage } from './sales-spaces-page-context';

const PRESETS = Object.entries(SALES_SPACE_PRESETS) as [keyof typeof SALES_SPACE_PRESETS, string][];
const isPreset = (color: string): boolean => PRESETS.some(([, hex]) => hex === color);
const clamp = (x: number): number => Math.min(1, Math.max(0, x));

export function SalesSpaceColor(): ReactElement {
  const { salesSpace, salesSpaces, actions } = useSalesSpacesPage();
  const { copy, salesSpaceName } = useSalesSpaceCopy();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [color, setColor] = useState(salesSpace.color);
  const [own, setOwn] = useState(false);
  const [saving, setSaving] = useState(false);
  const group = useId();
  const words = copy.color;

  const show = (next: boolean): void => {
    setOpen(next);
    if (!next) return;
    setColor(salesSpace.color);
    setOwn(!isPreset(salesSpace.color));
  };
  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      await actions.updateSalesSpace(salesSpace.id, { color });
      setOpen(false);
      showToast({
        tone: 'success',
        title: copy.page.saved,
        description: interpolate(words.saved, { name: salesSpaceName(salesSpace) }),
      });
    } catch (cause) {
      showToast({
        tone: 'error',
        title: copy.page.notSaved,
        description: describeApiError(cause, 'connections'),
      });
    } finally {
      setSaving(false);
    }
  };
  const alike = salesSpaces.filter(
    (f) => !f.draft && f.id !== salesSpace.id && looksAlike(f.color, color)
  );

  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger asChild>
        <button type="button" className="fc-open">
          <i style={{ background: salesSpace.color }} aria-hidden="true" />
          {words.open}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="fc-pop"
        align="start"
        animated
        aria-label={interpolate(words.title, { name: salesSpaceName(salesSpace) })}
      >
        <div className="fc-sample">
          <span>{words.inOrders}</span>
          <Sample color={color} />
        </div>
        <SegmentedControl
          aria-label={words.kind}
          value={own ? 'own' : 'ready'}
          onChange={(value) => setOwn(value === 'own')}
          options={[
            { value: 'ready', label: words.ready },
            { value: 'own', label: words.own },
          ]}
        />
        {/* Both lie in one place, so switching between them moves nothing. */}
        <div className="fc-stack">
          <div
            className="fc-set"
            role="radiogroup"
            aria-label={words.ready}
            inert={own}
            data-off={own || undefined}
          >
            {PRESETS.map(([key, hex]) => (
              <label key={key} className={cx('fc-pick', color === hex && 'is-on')}>
                <input
                  type="radio"
                  name={group}
                  checked={color === hex}
                  onChange={() => setColor(hex)}
                />
                <i style={{ background: hex, color: inkOn(hex) }}>{color === hex && <Tick />}</i>
                <span>{words.names[key]}</span>
              </label>
            ))}
          </div>
          <div inert={!own} data-off={!own || undefined}>
            <OwnColor key={String(own)} color={color} onChange={setColor} />
          </div>
        </div>
        <p className="fc-near" role="status">
          {alike.length > 0 &&
            (alike.length > 1
              ? interpolate(words.alikeMore, {
                  name: salesSpaceName(alike[0]),
                  n: alike.length - 1,
                })
              : interpolate(words.alike, { name: salesSpaceName(alike[0]) }))}
        </p>
        <div className="fc-foot">
          <Button tone="ghost" onClick={() => setOpen(false)}>
            {copy.faults.cancel}
          </Button>
          <Button
            tone="primary"
            disabled={saving || color === salesSpace.color}
            onClick={() => void save()}
          >
            {copy.faults.save}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The chip of the sales space's first sales account, with both names out. */
function Sample({ color }: { color: string }): ReactElement {
  const { salesSpace, list } = useSalesSpacesPage();
  const { salesSpaceName, platformName } = useSalesSpaceCopy();
  const account = list.find((a) => a.places.includes('sales')) ?? list[0];
  return (
    <span
      className="connection-chip connection-chip--sales-space connection-chip--name-first connection-chip--expanded"
      style={salesSpaceColorVars(color) as CSSProperties}
    >
      <span className="connection-chip__tab">
        <span>{salesSpaceName(salesSpace)}</span>
      </span>
      <span className="connection-chip__face">
        <span className="connection-chip__dot" aria-hidden="true" />
        <span className="connection-chip__label">
          {account?.name ?? salesSpaceName(salesSpace)}
        </span>
      </span>
      {account && (
        <span className="connection-chip__reveal">
          <span className="connection-chip__name">{platformName(account.platformType)}</span>
        </span>
      )}
    </span>
  );
}

interface OwnColorProps {
  color: string;
  onChange: (hex: string) => void;
}

function OwnColor({ color, onChange }: OwnColorProps): ReactElement {
  const words = useSalesSpaceCopy().copy.color;
  // Kept apart from the hex: black and grey have no hue of their own and the handle would jump.
  const [hsv, setHsv] = useState(() => toHsv(color));
  const [text, setText] = useState(color.toUpperCase());
  const area = useRef<HTMLDivElement>(null);
  const errorId = useId();
  const [hue, saturation, value] = hsv;
  const wrong = readHex(text) === null;
  const pure = { '--h': fromHsv([hue, 1, 1]) } as CSSProperties;

  const move = (next: typeof hsv): void => {
    const hex = fromHsv(next);
    setHsv(next);
    setText(hex.toUpperCase());
    onChange(hex);
  };
  const point = (event: PointerEvent): void => {
    const box = area.current?.getBoundingClientRect();
    if (!box) return;
    move([
      hue,
      clamp((event.clientX - box.left) / box.width),
      clamp(1 - (event.clientY - box.top) / box.height),
    ]);
  };
  const press = (event: KeyboardEvent): void => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const by = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    }[event.key];
    if (!by) return;
    event.preventDefault();
    move([hue, clamp(saturation + by[0]), clamp(value + by[1])]);
  };

  return (
    <div className="fc-own">
      <div
        ref={area}
        className="fc-area"
        role="slider"
        tabIndex={0}
        aria-label={words.area}
        aria-valuenow={Math.round(saturation * 100)}
        aria-valuetext={interpolate(words.areaValue, {
          saturation: Math.round(saturation * 100),
          brightness: Math.round(value * 100),
        })}
        style={pure}
        onKeyDown={press}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          point(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons) point(event);
        }}
      >
        <i
          style={{
            left: `${saturation * 100}%`,
            top: `${(1 - value) * 100}%`,
            background: fromHsv(hsv),
          }}
        />
      </div>
      <input
        className="fc-hue"
        type="range"
        min={0}
        max={359}
        value={Math.round(hue)}
        aria-label={words.hue}
        style={pure}
        onChange={(event) => move([Number(event.target.value), saturation, value])}
      />
      <label className="fc-hex">
        <span>{words.code}</span>
        <i style={{ background: fromHsv(hsv) }} />
        <Input
          value={text}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={wrong}
          aria-describedby={errorId}
          onChange={(event) => {
            const hex = readHex(event.target.value);
            setText(event.target.value);
            if (hex === null) return;
            setHsv(toHsv(hex));
            onChange(hex);
          }}
          onBlur={() => {
            if (wrong) setText(fromHsv(hsv).toUpperCase());
          }}
        />
      </label>
      <span id={errorId} className="sr-only">
        {wrong ? words.wrongCode : ''}
      </span>
    </div>
  );
}
