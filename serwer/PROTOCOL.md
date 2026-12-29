# Protokół „Razem w zupie”, wersja 2

Niezależny od silnika: czysty WebSocket i tekstowe ramki JSON. Wzorcem jest `src/index.ts`, testem `test.mjs`.

## Połączenie
`wss://<adres>/ws?room=<KOD>`. KOD to 10 znaków z `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, losowany przez klienta
kryptograficznie. Zły kod: HTTP 400; pokój zapchany gniazdami: HTTP 503.

### Szybka gra (pokoje publiczne)
KOD może być też `PUB1`…`PUB9`. Klient łączy się z `PUB1`; po zamknięciu 4002 od razu próbuje następnego.
Po zerwaniu wraca do tego samego numeru. Osobnego matchmakera nie ma, więc nie kosztuje to dodatkowych żądań.

## Gdzie są inni
Serwer nie ma osobnej wiadomości: pozycje wszystkich w pokoju przychodzą w `s`. Klient sam rysuje radar i strzałki,
a „płyń do gracza” to przeniesienie własnego stworka obok jego ostatniej pozycji (gra HTML: nie częściej niż co 15 s).

Pierwsza wiadomość musi być `join`. Tekst `ping` (nie JSON) dostaje `pong`; wysyłać co ok. 20 s.

## Jednostki
- Pozycja `x`, `y` w jednostkach świata gry HTML (±1e7), oś y w dół.
- `a`: kierunek w radianach, 0 = +x, rosnąco w stronę +y.
- `m`: masa (1…1e8). Promień ciała: `r = 9 + 2.2 * m^0.42`.
- Serwer odrzuca trafienie, gdy dystans > `12*r(atakujący) + 12*r(ofiara)`.

Nowy klient musi trzymać te same jednostki i wzór albo przeliczać je na krawędzi sieci.

## Części (`eq`)
`{ "<slot>": { "type": "<a-z, 1–12 znaków>", "tier": 1|2|3 } }`; sloty: `head L1 R1 L2 R2 L3 R3 tail`.
Nazwy typów to klucze `PARTS` w grze HTML; nieznany typ klient pomija.

## Imiona
Serwer przydziela numer `k` (0…13), inny dla każdej osoby w pokoju. Klient mapuje go na listę:
Zbyszek, Grażka, Bogdan, Halina, Mietek, Jadzia, Zenek, Wiesia, Janusz, Krysia, Stefan, Danka, Rysiek, Bożenka.

## Od klienta
| wiadomość | kiedy |
|---|---|
| `{"t":"join","v":2,"eq":{…}}` | raz, po otwarciu |
| `{"t":"s","x":0,"y":0,"a":0,"m":8,"dead":0}` | do 10/s; bez zmian 1/s. `dead`=1 też w pauzie i menu |
| `{"t":"eq","eq":{…}}` | po zmianie części |
| `{"t":"drab","l":[[imię,gatunek,charakter,poziom,blizny,barwa,flagi],…]}` | wspólna drabina; serwer przyjmuje ją tylko od gracza z najniższym `id` w pokoju |
| `{"t":"hit","to":id}` | moja głowa dotknęła ciała gracza `id` (nie częściej niż co 900 ms) |
| `{"t":"got","to":id,"g":masa}` | po `hit` od `id`: oddaję mu tyle masy |
| `{"t":"ko","to":id}` | po `hit` od `id`: ten cios mnie zabił |

## Od serwera
| wiadomość | znaczenie |
|---|---|
| `{"t":"welcome","id":1,"k":5,"peers":[{"id","k","eq"}]}` | jesteś w pokoju |
| `{"t":"join","id","k","eq"}` / `{"t":"left","id"}` | ktoś wszedł / wyszedł |
| `{"t":"s","id","x","y","a","m","dead"}`, `{"t":"eq","id","eq"}` | stan innych |
| `{"t":"drab","id","l"}` | drabina najstarszego w pokoju (same liczby, do 6 wpisów po 7) |
| `{"t":"hit","id"}` | dostajesz cios od `id`; stratę liczysz sam |
| `{"t":"got","id","g"}`, `{"t":"ko","id"}` | odpowiedź ofiary na twój cios (`g` przycięte przez serwer) |

`got` i `ko` działają tylko do 2 s po `hit`; `got` wysłać przed `ko`.

## Zasady klienta
- Obrażenia liczy ofiara. Gra HTML: strata = `masa * clamp(0.08 * m_atak / masa, 0.02, 0.2)`, atakujący dostaje połowę,
  0,8 s nietykalności po ciosie, śmierć gdy zostałoby mniej niż 4.
- Po zerwaniu łączyć ponownie z rosnącą przerwą (1, 2, 4… do 15 s) i znów wysłać `join`.

## Limity i zamknięcia
Ramka do 1 KB, 8 graczy, zapas 40 wiadomości odnawiany 20/s.
1002 zła wersja (nie ponawiać) · 4002 pełny pokój (nie ponawiać) · 1008 za szybko · 1009 za duże · 1007 nie JSON.

## Gar paczki (`POST /gar?room=KOD`)
Pamięć prywatnego pokoju, działa bez WebSocketa. Tylko kod 10-znakowy (nie `PUB…`). Treść: JSON do 1 KB.

| pole | |
|---|---|
| `who` | token gracza, 16 znaków z alfabetu kodu, losowany raz i trzymany na telefonie; nie wraca w odpowiedzi |
| `op` | `sync` (odczyt), `death`, `boil` (wykipienie), `avenge`, `feed` (dokarmienie wspólnego gara) |
| `u` | id zdarzenia (8–16 znaków `A-Z0-9`), przy każdym `op` poza `sync`; powtórka nic nie zmienia |
| `since` | ostatnie widziane `seq`; `news` zawiera tylko nowsze |
| `m`, `d`, `eq` | `death`/`boil`: masa, głębokość 0–9, części |
| `killer` | `death`: `{"sp":"krab","hue":30,"r":1.4,"eq":{…}}`, `r` = masa zabójcy / masa ofiary (1–2,5) |
| `f` | `feed`: kęsy od ostatniego zgłoszenia (drobina = 1, stwór = 5), do 1000 |
| `nem` | `avenge`: id pokonanego nemezis; `death`: id nemezis, który zabił (awansuje) |

Odpowiedź: `{"you","seq","players":[{"id","k"}],"bones":[{"id","by","m","d","eq"}],"nems":[{"id","of","sp","hue","r","lvl","eq"}],"news":[{"n","kind","who","by"}]}`.
`news.kind`: `death`, `boil`, `ate` (`by` = id nemezis), `avenged` (`who` pomszczony, `by` mściciel), `pot`
(wspólny gar zakipiał, `who` dorzucił ostatni kęs).

Każda odpowiedź niesie też `fill`, `goal` i `boils`: ile jest w garze, ile trzeba i ile razy już zakipiał.
Nadmiar przechodzi do następnego garu. Klient liczy swoje: gdy `boils` urosło od ostatnio widzianego, odpala
u siebie kipienie (raz, choćby przegapił kilka).
Limity: 30 ości, 40 wieści, 14 graczy na gar, 60 zapytań na minutę na gar. 400 złe dane, 403 pełny gar, 413 za duże, 429 za często.

`join` przyjmuje też `who`: gracz znany w garze dostaje zawsze to samo imię, o ile jest wolne.
