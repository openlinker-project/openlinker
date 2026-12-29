// SCRATCH - untracked. Mockup elements OpenLinker cannot do today (checked against origin/main, 21.12.2026).
// Each one is a numbered pin on the screen and a row in "Co się zmienia".
export const NEW = [
  { n: 1, what: 'Nadwyżka sztuk i „Dodaj produkt spoza zwrotu”', today: 'Przyjęcie ponad zgłoszenie jest blokowane (over-receipt). Dla nadwyżki: osobny zwrot.', ref: '' },
  { n: 2, what: 'Ocena stanu sztuki (Nowy, Otwarty, Ślady użycia, Uszkodzony)', today: 'Przyjęcie zapisuje ilość i notatkę.', ref: '' },
  { n: 3, what: '„Do naprawy” i „Do decyzji”', today: 'Dwie decyzje: na stan albo utylizacja. „Do decyzji” = przyjęte, bez decyzji.', ref: '' },
  { n: 4, what: 'Zdjęcia przy przyjęciu', today: 'Brak zdjęć w zwrotach.', ref: '' },
  { n: 5, what: 'Numer seryjny „Zgodny ze sprzedanym”', today: 'Numer przychodzi tylko z Allegro, bez porównania ze sprzedaną sztuką.', ref: '' },
  { n: 6, what: 'Zwrot pieniędzy z OL i automatycznie według reguły', today: 'Allegro, Erli, Shoper, WooCommerce: operator potwierdza zwrot zrobiony w kanale. Przelew z OL: Amazon i Shopify, po włączeniu.', ref: '' },
  { n: 7, what: 'Wymiana na inny rozmiar albo produkt', today: 'Brak. W Allegro: odmowa z kodem „Wysłano nowy towar” i ręczne nowe zamówienie.', ref: '' },
  { n: 8, what: 'Reklamacja jako osobny rodzaj, termin i decyzje', today: 'Zwrot dodany ręcznie z powodem „wada”.', ref: '' },
  { n: 9, what: 'Wiadomości od kupującego i spór Allegro', today: 'W PR #4584 (epik #3521), wątek przy zamówieniu. Decyzje w sporze: link do Allegro. Erli i Shoper bez wiadomości.', ref: '#3521' },
  { n: 10, what: 'Termin i skutek po terminie', today: 'OL nie zna terminów zwrotu ani reklamacji.', ref: '' },
  { n: 11, what: 'Wniosek o zwrot prowizji Allegro', today: 'Brak, zaplanowane.', ref: '#2379' },
  { n: 12, what: 'Lista: wyszukiwarka, akcje zbiorcze, CSV, zakładki „W sporze” i „W drodze”', today: 'Segmenty: Do przyjęcia, Do rozdysponowania, Przyjęcie zablokowane, Zwrot pieniędzy w toku, Niepowiązane, Otwarte. Filtr kanału jest.', ref: '' },
  { n: 13, what: 'Etykieta do kupującego jako krok zwrotu, cena przesyłki, kod InPost na zwrot', today: 'Dodatkowa etykieta do zamówienia, bez ceny. Paczek zwrotnych OL nie nadaje.', ref: '' },
  { n: 14, what: 'Reguły zwrotów (zwrot pieniędzy, odmowa, warunek stanu i kwoty, kolejność) i raport powodów', today: 'Automatyzacje: przy zwrocie tylko warunek kanału, akcje bez zwrotu i odmowy, bez kolejności. Brak analityki zwrotów, 5 kodów powodu.', ref: '' },
  { n: 15, what: 'Skan etykiety paczki zwrotnej', today: 'Brak szukania po numerze przesyłki i kodzie zwrotu.', ref: '' },
  { n: 16, what: 'Korekta faktury automatycznie i e-mailem', today: 'OL proponuje korektę, operator ją wystawia i wysyła.', ref: '' },
  { n: 17, what: 'Zwroty Erli, Shoper, WooCommerce i PrestaShop pobierane z kanału', today: 'Zwroty z kanału: Allegro, Amazon, Shopify. Pozostałe dodaje się ręcznie.', ref: '' },
  { n: 18, what: 'Decyzje o pieniądzach przy stanowisku przyjęcia', today: 'Pakowacz nie ma zapisu w zwrotach. Przyjęcie i decyzje: admin i operator.', ref: '' },
  { n: 19, what: 'Załączniki i dowolny powód w odmowie', today: 'Odmowa: kod Allegro i komentarz do 250 znaków, tylko Allegro i Shopify.', ref: '' },
  { n: 20, what: 'Zwrot pieniędzy zrobiony przez kanał (Allegro Ochrona Kupujących, automatyczny zwrot Allegro i Amazon, FBA, Ochrona Kupujących Erli)', today: 'OL nie czyta, kto oddał pieniądze. Ryzyko podwójnego zwrotu.', ref: '' },
  { n: 21, what: 'Akceptacja zgłoszenia przed paczką (Shopify, Shoper)', today: 'OL nie akceptuje zwrotu pobranego z kanału. Shopify: tylko odmowa.', ref: '' },
  { n: 22, what: 'Zwrot anulowany przez kanał (Erli, 14 dni bez nadania)', today: 'Brak takiego stanu. Zwrot zostaje w „Do przyjęcia”.', ref: '' },
  { n: 23, what: 'Reklamacja Allegro: „czy towar ma wrócić”, decyzja w Allegro, termin z API', today: 'Brak. API Allegro to umożliwia (/sale/issues/{id}/status).', ref: '' },
  { n: 24, what: 'Ostrzeżenie o podwójnym stanie, gdy sklep sam przywraca towar przy zwrocie (PrestaShop, WooCommerce, Shopify, Shoper)', today: 'Brak. OL dodaje na stan niezależnie od sklepu.', ref: '' },
] as const;
export type NewN = (typeof NEW)[number]['n'];
