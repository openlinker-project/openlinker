// SCRATCH - untracked. Mock data for the RMA flow mockup. Same cases as the previous version of the mockup,
// so the reviewer compares the design and not the example.

export type Tone = 'normal' | 'urgent' | 'problem';

export interface ListRow {
  id: string;
  product: string;
  more?: number;
  img?: string;
  buyer: string;
  kind: 'Zwrot' | 'Reklamacja';
  channel: string;
  next: string;
  nextTone: Tone;
  amount: string;
  due: string;
  dueTone: Tone;
  /** What happens when the deadline passes, when the channel or the law says so. */
  after?: string;
  tab: 'todo' | 'dispute';
  to?: string;
}

// The "next step" and deadline wording is the app's own (#4624 E7 pixel pass):
// the list derives it from the return's data, so the mockup shows only steps the
// app can tell. Past 7 days a deadline reads as a date.
export const LIST: ListRow[] = [
  { id: 'A-4471-Z1', product: 'Koszulka Adidas Essentials, M', more: 1, img: 'products/OL-ADIDAS-IA4845.jpg', buyer: 'Anna Kowalska', kind: 'Zwrot', channel: 'Allegro', next: 'Zwróć pieniądze', nextTone: 'normal', amount: '178,32 zł', due: 'za 2 dni', dueTone: 'urgent', tab: 'todo' },
  { id: 'S-1088-R1', product: 'Kurtka zimowa Helly Hansen, L', buyer: 'Piotr Zieliński', kind: 'Reklamacja', channel: 'Shoper', next: 'Podejmij decyzję', nextTone: 'normal', amount: '459,00 zł', due: 'za 3 dni', dueTone: 'normal', after: 'potem uznana', tab: 'todo' },
  { id: 'E-2291-Z1', product: 'Kubek emaliowany 300 ml', more: 1, img: 'products/OL-MUG-LIN-300.jpg', buyer: 'Kamil Wrona', kind: 'Zwrot', channel: 'Erli', next: 'Dokończ przyjęcie, 1 szt.', nextTone: 'normal', amount: '29,98 zł', due: 'za 7 dni', dueTone: 'normal', tab: 'todo', to: 'detail-over-hold' },
  { id: 'W-5530-Z1', product: 'Wiertarko-wkrętarka Bosch GSR 12V-15', img: 'products/OL-BOSCH-GSR12V15.jpg', buyer: 'Ewa Dąbrowska', kind: 'Zwrot', channel: 'WooCommerce', next: 'Stan nie został dodany', nextTone: 'problem', amount: '499,00 zł', due: '30.12', dueTone: 'normal', tab: 'todo' },
  { id: 'AZ-8812-Z1', product: 'Aparat Canon PowerShot SX740 HS', img: 'products/OL-CANON-SX740LE.jpg', buyer: 'Tomasz Nowicki', kind: 'Zwrot', channel: 'Amazon', next: 'Zwróć pieniądze', nextTone: 'normal', amount: '1449,00 zł', due: '02.01', dueTone: 'normal', tab: 'todo' },
  { id: 'A-4588-R1', product: 'Aparat Canon PowerShot SX740 HS', img: 'products/OL-CANON-SX740LE.jpg', buyer: 'Tomasz Nowicki', kind: 'Reklamacja', channel: 'Allegro', next: 'Czy towar ma wrócić?', nextTone: 'normal', amount: '1449,00 zł', due: '30.12', dueTone: 'normal', tab: 'todo', to: 'claim-allegro' },
  { id: 'SH-2240', product: 'Koszulka Adidas Essentials, M', img: 'products/OL-ADIDAS-IA4845.jpg', buyer: 'Ola Nowak', kind: 'Zwrot', channel: 'Shopify', next: 'Zaakceptuj zgłoszenie', nextTone: 'normal', amount: '129,00 zł', due: '', dueTone: 'normal', tab: 'todo', to: 'detail-request' },
  { id: 'PS-1042-Z1', product: 'Mydło naturalne, klasyczne', img: 'products/OL-SOAP-NATURAL.jpg', buyer: 'Karolina Sowa', kind: 'Zwrot', channel: 'PrestaShop', next: 'Zwróć pieniądze', nextTone: 'normal', amount: '39,80 zł', due: '29.12', dueTone: 'normal', tab: 'todo', to: 'detail-ps' },
  { id: 'A-4519-Z1', product: 'Koszulka Adidas Essentials, M', img: 'products/OL-ADIDAS-IA4845.jpg', buyer: '', kind: 'Zwrot', channel: 'Allegro', next: 'Powiąż z zamówieniem', nextTone: 'problem', amount: '', due: '', dueTone: 'normal', tab: 'todo' },
  { id: 'A-4502-R1', product: 'Plecak miejski Herschel', buyer: 'Marta Lis', kind: 'Reklamacja', channel: 'Allegro', next: 'Podejmij decyzję', nextTone: 'normal', amount: '249,00 zł', due: 'za 1 dzień', dueTone: 'urgent', tab: 'dispute' },
];
export const CHANNELS = ['Allegro', 'Shoper', 'Erli', 'WooCommerce', 'PrestaShop', 'Amazon', 'Shopify'] as const;

export const TABS = [
  { value: 'todo', label: 'Do zrobienia', count: 9 },
  { value: 'dispute', label: 'W sporze', count: 1 },
  { value: 'transit', label: 'W drodze', count: 6 },
  { value: 'closed', label: 'Zamknięte', count: 214 },
] as const;

/* ---------- receiving ---------- */
export interface Parcel { id: string; title: string; buyer: string; channel: string; kind: 'return' | 'complaint' | 'exchange'; img: string; note: string; to: string }
export const PARCELS: Parcel[] = [
  { id: 'A-4471-Z1', title: 'Koszulka Adidas Essentials, szara, M i 3 inne', buyer: 'Anna Kowalska', channel: 'Allegro', kind: 'return', img: 'products/OL-ADIDAS-IA4845.jpg', note: 'Bez numeru przesyłki', to: 'receive-item' },
  { id: 'W-1130-R1', title: 'Wiertarko-wkrętarka Bosch GSR 12V-15', buyer: 'Piotr Zieliński', channel: 'WooCommerce', kind: 'complaint', img: 'products/OL-BOSCH-GSR12V15.jpg', note: 'Bez numeru przesyłki', to: 'receive-complaint' },
  { id: 'S-1120-W1', title: 'Koszulka Adidas Essentials, szara, M', buyer: 'Ola Nowak', channel: 'Shoper', kind: 'exchange', img: 'products/OL-ADIDAS-IA4845.jpg', note: 'Bez numeru przesyłki', to: 'receive-exchange' },
  { id: 'E-2291-Z1', title: 'Kubek emaliowany 300 ml, biały, 2 szt.', buyer: 'Kamil Wrona', channel: 'Erli', kind: 'return', img: 'products/OL-MUG-LIN-300.jpg', note: 'Bez numeru przesyłki', to: 'receive-qty' },
  { id: 'SH-2210-Z1', title: 'Aparat Canon PowerShot SX740 HS', buyer: 'Tomasz Nowicki', channel: 'Shopify', kind: 'return', img: 'products/OL-CANON-SX740LE.jpg', note: 'Bez numeru przesyłki', to: 'receive-item' },
];
export const KIND_LABEL = { return: 'Zwrot', complaint: 'Reklamacja', exchange: 'Wymiana' } as const;

export interface Unit { id: string; name: string; short: string; img: string; ean: string; sku: string; bundle?: string; qty?: number; ordered?: number; serial?: string }
export const UNITS: Unit[] = [
  { id: 'u1', name: 'Koszulka Adidas Essentials, szara, M', short: 'Koszulka, M', img: 'products/OL-ADIDAS-IA4845.jpg', ean: '4066746201234', sku: 'OL-ADIDAS-IA4845' },
  { id: 'u2', name: 'Mydło naturalne, klasyczne', short: 'Mydło klasyczne', img: 'products/OL-SOAP-NATURAL.jpg', ean: '5901234000011', sku: 'OL-SOAP-NATURAL', bundle: 'Zestaw mydeł, 3 sztuki' },
  { id: 'u3', name: 'Mydło naturalne, lawendowe', short: 'Mydło lawendowe', img: 'products/OL-SOAP-NATURAL-LAV.jpg', ean: '5901234000028', sku: 'OL-SOAP-NATURAL-LAV', bundle: 'Zestaw mydeł, 3 sztuki' },
  { id: 'u4', name: 'Mydło naturalne, różane', short: 'Mydło różane', img: 'products/OL-SOAP-NATURAL-ROSE.jpg', ean: '5901234000035', sku: 'OL-SOAP-NATURAL-ROSE', bundle: 'Zestaw mydeł, 3 sztuki' },
];
export const DRILL: Unit = { id: 'c1', name: 'Wiertarko-wkrętarka Bosch GSR 12V-15', short: 'Wiertarka', img: 'products/OL-BOSCH-GSR12V15.jpg', ean: '3165140871234', sku: 'OL-BOSCH-GSR12V15', serial: '3601JG3000 2481' };
export const MUG: Unit = { id: 'g1', name: 'Kubek emaliowany 300 ml, biały', short: 'Kubek, biały', img: 'products/OL-MUG-LIN-300.jpg', ean: '5907001230045', sku: 'OL-MUG-LIN-300', qty: 2, ordered: 10 };
export const SHIRT_M: Unit = { id: 'x1', name: 'Koszulka Adidas Essentials, szara, M', short: 'Koszulka, M', img: 'products/OL-ADIDAS-IA4845.jpg', ean: '4066746201234', sku: 'OL-ADIDAS-IA4845-M' };

export const CONDITIONS = [
  { value: 'new', label: 'Nowy, z metką', fate: 'stock' },
  { value: 'open', label: 'Otwarty, bez śladów użycia', fate: 'stock' },
  { value: 'used', label: 'Ślady użycia', fate: 'hold' },
  { value: 'broken', label: 'Uszkodzony', fate: 'repair' },
] as const;
export const DEFECT = [
  { value: 'yes', label: 'Tak, wada jest' },
  { value: 'no', label: 'Nie widać wady' },
  { value: 'service', label: 'Trzeba sprawdzić w serwisie' },
] as const;
export const FATES = [
  { value: 'stock', label: 'Na stan', hint: 'Wraca do sprzedaży' },
  { value: 'repair', label: 'Do naprawy', hint: 'Wraca po naprawie' },
  { value: 'hold', label: 'Do decyzji', hint: 'Poza sprzedażą. Potem outlet, dostawca albo utylizacja' },
  { value: 'dispose', label: 'Utylizacja', hint: 'Odpis ze stanu' },
] as const;
export const SURPLUS = [
  { value: 'add', label: 'Dopisz do zwrotu', hint: 'Sztuka na stan, zwrot pieniędzy za 3 szt.' },
  { value: 'back', label: 'Odeślij klientowi', hint: 'Sztuka poza stanem, etykieta na stronie zwrotu' },
  { value: 'hold', label: 'Do wyjaśnienia', hint: 'Sztuka poza stanem, decyzja na stronie zwrotu' },
] as const;
// The report groups by the app's neutral reason vocabulary (the refund reasons).
export const REASON_CODES = [
  { label: 'Kupujący zmienił zdanie', share: 44 },
  { label: 'Towar był wadliwy', share: 21 },
  { label: 'Towar nie zgadzał się z ofertą', share: 15 },
  { label: 'Inny powód', share: 11 },
  { label: 'Wysłano niewłaściwy towar', share: 9 },
] as const;

/* ---------- return detail ---------- */
export const RETURN = {
  id: 'A-4471-Z1',
  buyer: 'Anna Kowalska',
  company: 'Meblex sp. z o.o.',
  order: 'A-4471',
  channel: 'Allegro',
  quote: 'Koszulka jest za mała, zamówię rozmiar L. Mydła wracają, bo w zestawie było jedno różane, a mam uczulenie.',
  lines: [
    { name: 'Koszulka Adidas Essentials, szara, M', img: 'products/OL-ADIDAS-IA4845.jpg', state: 'Nowa, z metką, na stan', amount: '129,00 zł' },
    { name: 'Zestaw mydeł, 2 z 3', img: 'products/OL-SOAP-NATURAL.jpg', state: 'Różanego nie było w paczce', amount: '39,33 zł', note: 'Zestaw: 59,00 zł za 3 sztuki.' },
  ],
  shipping: '9,99 zł',
  total: '178,32 zł',
  photos: [
    { src: 'products/photo-shirt-full.jpg', alt: 'Koszulka, cała' },
    { src: 'products/photo-shirt-collar.jpg', alt: 'Koszulka, kołnierzyk' },
    { src: 'products/photo-soap-close.jpg', alt: 'Mydło lawendowe' },
  ],
};

export const REFUSE_REASONS = [
  'Towar zniszczony albo używany',
  'Wrócił inny towar niż kupiony',
  'Kupiła firma bez prawa do zwrotu',
  'Minął termin zwrotu',
  'Inny powód',
] as const;
export const RESOLUTIONS = [
  { value: 'new', label: 'Wysłałem nowy towar' },
  { value: 'fixed', label: 'Naprawiłem towar' },
  { value: 'part', label: 'Dosłałem brakującą część' },
] as const;

export const DECISIONS = [
  { value: 'swap', label: 'Wymiana', hint: 'Powstanie nowe zamówienie za 0,00 zł.', msg: 'Uznajemy reklamację. Wysyłamy nową kurtkę w tym samym rozmiarze, nadamy ją jutro.' },
  { value: 'fix', label: 'Naprawa', hint: 'Naprawiony towar wraca do klienta.', msg: 'Uznajemy reklamację. Naprawimy zamek i odeślemy kurtkę.' },
  { value: 'cut', label: 'Obniżenie ceny', hint: 'Zwrot części ceny. Towar zostaje u klienta.', msg: '' },
  { value: 'money', label: 'Zwrot pieniędzy', hint: 'Zwrot 459,00 zł. Towar nie wraca do sprzedaży.', msg: '' },
  { value: 'no', label: 'Odrzucenie', hint: 'Klient może się odwołać.', msg: '' },
] as const;
