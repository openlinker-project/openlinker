// Ported from libs/ui/src/components/qr-code/qr-code.stories.tsx (the design book) for design-sync.
import { QrCode } from '@openlinker/ui';


const url = 'https://app.openlinker.io/bench/pair?code=PK-4F7Q-9XZ2';

export const Default = () => <QrCode value={url} ariaLabel="Pair this pack station" />;
export const Large = () => <QrCode value={url} size={240} ariaLabel="Pair this pack station" />;
export const HighErrorCorrection = () => <QrCode value="ORD-2026-118342" errorCorrectionLevel="H" ariaLabel="Order ORD-2026-118342" />;
