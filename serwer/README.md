# Serwer „Razem w zupie”

Cloudflare Worker + Durable Objects (SQLite, WebSocket Hibernation). Jeden pokój = jeden obiekt.
Na żywo przekazuje tylko stan graczy; jedzenie i potwory każdy telefon liczy sam. Zapisuje jedynie
„gar paczki” prywatnego pokoju (`src/gar.ts`): ości, nemezis, wieści i wspólny licznik żarcia, same liczby.
`/` to gra w przeglądarce (kopia `../index.html` z chwili wdrożenia), `/ws?room=KOD` to WebSocket.
Protokół dla klientów (dowolny silnik): [PROTOCOL.md](PROTOCOL.md).

## Wdrożenie (jednorazowo, w panelu Cloudflare)
1. Workers & Pages → Create → Import a repository → `rosolak`.
2. Nazwa projektu `rosolak`, katalog główny (Root directory) `serwer`, deploy command `npx wrangler deploy`.
3. Adres `rosolak.<twoja-subdomena>.workers.dev` wpisać w `SERWER` w kliencie gry, żeby apka go znała.

Każdy push na `main` (także publikacja nowej wersji gry) wdraża od nowa; gracze łączą się ponownie sami.

## Liczby
| | |
|---|---|
| Graczy w pokoju | 8 |
| Wiadomości od gracza | do 10/s w ruchu, 1/s bez zmian; serwer zrywa powyżej 20/s po wyczerpaniu zapasu 40 |
| Rozmiar | ok. 70 B, limit 1 KB |
| Ruch oczekiwany | kilku znajomych, pojedyncze pokoje |

Darmowy plan (100 tys. żądań i 13 000 GB-s dziennie, reset o północy UTC): pokój może działać ok. 28 h
dziennie. Żądania: przy przeliczniku 20 wiadomości = 1 żądanie wystarcza na ok. 55 godzin grania jednego
gracza dziennie (4 graczy: ok. 14 h pokoju). Cennik podaje przelicznik dla rozliczeń, nie mówi wprost,
czy dotyczy darmowego limitu. Po przekroczeniu serwer stoi do północy, bez rachunku.

## Zabezpieczenia i granice
- Prywatny pokój: 10 losowych znaków; bez kodu nie da się dołączyć.
- Pokoje publiczne `PUB1`…`PUB9` („Graj online”): wejdzie do nich każdy, kto zna adres serwera.
- Żadnych danych osobowych ani czatu: imiona przydziela serwer jako numer z listy w grze.
- Serwer przepisuje każdą wiadomość pole po polu, sprawdza tempo i odległość trafień i przycina łup.
- Masę i pozycję zgłasza telefon, więc oszukać się da. To gra dla znajomych.
- Gar paczki: kto zna kod pokoju, czyta go i dopisuje. Zapis to kilka wierszy na jedno życie.
- Nie ma limitu na adres IP: ktoś, kto zna adres serwera, może wyczerpać dzienny darmowy limit.

## Praca nad kodem
`npm ci`, `npm run dev`, w drugim oknie `npm test`; `npm run check` sprawdza typy.
