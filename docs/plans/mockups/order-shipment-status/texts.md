# Texts (PL, verbatim)

The six words: Do wysłania, Wysłane, Doręczone, Wstrzymane, Problem, Anulowane.
The badge text of a status popover, one row per reason. Copied from #4665; the
running app must use these strings word for word. `(carrier text)` and
`(technical text)` are the quoted message and are hidden for a read-only role.

| kind | when | title | text | button |
|---|---|---|---|---|
| `todo` | No label yet | Nie ma jeszcze etykiety | Wygeneruj ją, naklej na paczkę i nadaj. | Przejdź do etykiety |
| `todo` | Label ready | Etykieta jest gotowa | Naklej ją, nadaj paczkę i oznacz ją jako nadaną. | Przejdź do wysyłki |
| `todo` | Waits for packing | Czeka na spakowanie | Spakuj zamówienie. Potem zostanie już tylko nadać paczkę. | Zobacz, co spakować |
| `todo` | Being packed | Ktoś właśnie to pakuje | Poczekaj, aż skończy. Potem zostanie już tylko nadać paczkę. |  |
| `todo` | Packed, label ready | Paczka jest spakowana | Nadaj ją i oznacz jako nadaną. | Przejdź do wysyłki |
| `todo` | Packed, no label | Spakowana, ale bez etykiety | Wygeneruj etykietę, naklej ją i nadaj paczkę. | Przejdź do etykiety |
| `todo` | Label cancelled | Etykieta została anulowana | Jeśli nadal chcesz wysłać paczkę, wygeneruj nową. | Przejdź do etykiety |
| `todo` | The channel ships | Tę wysyłkę obsługuje kanał sprzedaży | Nie generuj tu etykiety. Gdy kanał potwierdzi wysyłkę, status sam się zmieni. |  |
| `todo` | Return label | Etykieta zwrotna jest gotowa | Teraz kupujący nadaje paczkę do Ciebie. Nie musisz nic robić. |  |
| `sent` | Handed over | Paczka jest oznaczona jako nadana | Nie musisz nic robić. Jeśli jednak nadal leży u Ciebie, przekaż ją przewoźnikowi. |  |
| `sent` | In transit | Paczka jest w drodze | Nie musisz nic robić. Gdy przewoźnik potwierdzi doręczenie, status sam zmieni się na „Doręczone”. |  |
| `sent` | Return in transit | Zwrot jedzie do Ciebie | Nie musisz nic robić, dopóki paczka nie dotrze. |  |
| `sent` | Parcel could not be read | Etykieta już powstała | Nie udało się sprawdzić, czy paczka wyszła. Zobacz to w przesyłce. | Zobacz przesyłkę |
| `hold` | Not fully paid | Brakuje pełnej płatności | Poczekaj z wysyłką. Gdy przyjdzie płatność, zamówienie samo ruszy dalej. |  |
| `hold` | Not fully paid for 3 days | Nadal brakuje pełnej płatności | Sprawdź, czy wpłynęła część kwoty. Potem przypomnij o płatności albo anuluj zamówienie i oddaj wpłatę. | Otwórz zamówienie |
| `hold` | Refunded, no label | Zamówienie jest oznaczone jako zwrócone | Nie wysyłaj tej paczki i sprawdź, czy kupujący dostał pieniądze. | Otwórz zamówienie |
| `hold` | Refunded, has a label | Zamówienie jest oznaczone jako zwrócone | Nie wysyłaj tej paczki, anuluj etykietę i sprawdź, czy kupujący dostał pieniądze. | Otwórz zamówienie |
| `hold` | Held, no label | Ktoś wstrzymał to zamówienie | Na razie nie wysyłaj tej paczki. Wstrzymanie zdejmuje administrator. | Zobacz, dlaczego |
| `hold` | Held, has a label | Ktoś wstrzymał to zamówienie | Etykieta jest gotowa, ale nie nadawaj paczki. Wstrzymanie zdejmuje administrator. | Zobacz, dlaczego |
| `hold` | `routing-no-shipping-address` | Brakuje adresu dostawy | Czekamy, aż przekaże go kanał sprzedaży. Jeśli to się przeciąga, zapytaj kupującego. |  |
| `hold` | `routing-refused` | Nie ma skąd wysłać zamówienia | Najczęściej brakuje towaru. Gdy dotrze, popraw stan. Jeśli nie zdążysz na czas, napisz do kupującego. | Otwórz zamówienie |
| `hold` | `routing-failed` | Nie udało się wybrać magazynu | Nie musisz nic robić. Spróbujemy jeszcze raz automatycznie. |  |
| `hold` | Other routing block | Sprawdzamy, skąd wysłać zamówienie | Na razie nic nie rób. Jeśli to potrwa dłużej, otwórz zamówienie. | Otwórz zamówienie |
| `hold` | Order being edited | Zamówienie jest właśnie zmieniane | Poczekaj, aż zmiana się zapisze. |  |
| `bad` | Past the delivery deadline | Termin dostawy minął | Paczka nadal jest w drodze. Sprawdź ją w śledzeniu i daj znać kupującemu. | Zobacz przesyłkę |
| `bad` | Delivery problem | Przewoźnik ma kłopot z doręczeniem | Sprawdź w śledzeniu, co się stało, i daj znać kupującemu. | Zobacz przesyłkę |
| `bad` | Sent back | Przewoźnik odesłał paczkę do Ciebie | Zapytaj kupującego, czy wysłać ją jeszcze raz. Jeśli zrezygnował, a zapłacił, oddaj mu pieniądze. | Zobacz przesyłkę |
| `bad` / `off` | Sent back, order refunded / cancelled | Paczka wróciła do Ciebie | Sprawdź towar i przyjmij go na stan. Jeśli kupujący zapłacił, upewnij się, że dostał zwrot pieniędzy. | Zobacz przesyłkę |
| `bad` | Refunded, on its way | Zamówienie zwrócone, a paczka jedzie | Zapytaj przewoźnika, czy da się ją zawrócić. | Zobacz przesyłkę |
| `bad` | Label in doubt | Nie wiemy, czy etykieta powstała | Połączenie z przewoźnikiem się zerwało. Sprawdź u niego, czy etykieta już jest. Jeśli nie, wygeneruj ją jeszcze raz i nie zmieniaj danych. | Przejdź do etykiety |
| `bad` | Refused, recipient data | Przewoźnik odrzucił etykietę | (carrier text) Kliknij „Edytuj zamówienie”, popraw dane, a potem wygeneruj etykietę ponownie. | Otwórz zamówienie |
| `bad` | Refused, other | Przewoźnik odrzucił etykietę | (carrier text) Popraw dane i wygeneruj etykietę jeszcze raz. | Przejdź do etykiety |
| `bad` | Refused, no text | Przewoźnik odrzucił etykietę | Sprawdź szczegóły i wygeneruj ją jeszcze raz. | Zobacz przesyłkę |
| `bad` | Product deleted | Tego produktu nie ma już w katalogu | Usunięto go w sklepie, więc nie wyślemy zamówienia automatycznie. Otwórz je i zdecyduj, co dalej. | Otwórz zamówienie |
| `bad` | Product not matched | Produkt nie jest dopasowany | Dopasuj go do produktu z katalogu, a zamówienie ruszy dalej. | Dopasuj produkt |
| `bad` | Copy to the shop failed | Nie udało się przekazać zamówienia do sklepu | (technical text) Spróbuj przekazać zamówienie jeszcze raz. When the parcel has left, it starts with: Paczka jest już wysłana. | existing retry |
| `off` | Cancelled, has a label | Anulowane, ale ma gotową etykietę | Nie nadawaj tej paczki i anuluj etykietę. | Przejdź do etykiety |
| `off` | Cancelled, on its way | Anulowane, ale paczka już jedzie | Zapytaj przewoźnika, czy da się ją zawrócić. | Zobacz przesyłkę |
| `off` | Label replaced (not in the mockup) | Zastąpiona nową etykietą | Nie nadawaj tej paczki. Użyj nowej etykiety. | Zobacz przesyłkę |

Rules around the table:

- "Doręczone" and plain "Anulowane" have no popover unless the order carries extra badges.
- A read-only role reads "To zadanie dla osoby, która wysyła paczki." instead of the instruction, sees no carrier text, and the button is "Zobacz zamówienie". For a handed-over parcel it reads "Nie musisz nic robić."
- Facts: Nadana, Termin dostawy, Numer, Śledź paczkę.
