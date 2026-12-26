# Centrum oszczędności

Twoje centrum pieniędzy: Ekwador, Hirpol, DJ Fabek, Error i oszczędności w jednym miejscu.
Działa offline i samo synchronizuje się między telefonem a komputerem.

W tym repozytorium jest tylko kod aplikacji. Kwot ani historii tu nie ma.

## Uruchomienie (raz, ok. 10 minut)

### 1. Strona na GitHub Pages
1. Wgraj wszystkie pliki do repozytorium, do głównego folderu.
2. Wejdź w **Settings → Pages**, przy **Source** wybierz **Deploy from a branch**, a potem gałąź **main** i folder **/ (root)**.
3. Po chwili aplikacja jest pod adresem `https://TWOJ-LOGIN.github.io/NAZWA-REPO/`.

Na darmowym koncie GitHub Pages wymaga publicznego repozytorium.

### 2. Skrytka synchronizacji (Google Apps Script)
1. Wejdź na https://script.google.com i kliknij **Nowy projekt**.
2. Usuń to, co jest w edytorze, wklej całą zawartość `serwer/Code.gs` i zapisz.
3. **Wdróż → Nowe wdrożenie → Aplikacja internetowa**.
   - Wykonaj jako: **Ja**
   - Kto ma dostęp: **Każdy**
4. Zatwierdź dostęp do swojego konta. Google może ostrzec, że aplikacja jest niezweryfikowana. To Twój własny skrypt: **Zaawansowane → Przejdź do projektu**.
5. Skopiuj adres, który kończy się na `/exec`.
6. Wklej go do `config.js` między apostrofy: `url: 'https://script.google.com/macros/s/.../exec'`.

### 3. Hasło
Od razu otwórz aplikację i ustaw hasło (co najmniej 10 znaków). Na kolejnych urządzeniach wpisujesz to samo.

**Zapisz hasło w bezpiecznym miejscu. Nie da się go odzyskać ani zresetować.**

### 4. Ikona na ekranie
- iPhone: otwórz w Safari, **Udostępnij → Do ekranu początkowego**. Włącz synchronizację dopiero w aplikacji uruchomionej z ikony, bo ma osobną pamięć niż Safari.
- Android i komputer (Chrome): **Zainstaluj aplikację**.

## Jak to działa
- Każda zmiana zapisuje się najpierw na urządzeniu, więc zasięg nie jest potrzebny.
- Otwarta aplikacja sprawdza nowe dane co kilka sekund, a gdy jej nie używasz, co ok. 20 sekund. Zamknięta nadrabia wszystko po otwarciu.
- Gdy ta sama operacja zostanie zmieniona na dwóch urządzeniach, zostaje późniejsza wersja. Różne operacje zawsze się łączą.
- Dane są szyfrowane na urządzeniu (AES-256-GCM, klucz z hasła przez PBKDF2). W arkuszu Google leżą tylko zaszyfrowane wiersze. Nie edytuj ich.
- PIN (4 cyfry) blokuje ekran po 10 minutach. To zasłona, a nie szyfrowanie danych na urządzeniu, dlatego miej też blokadę telefonu i komputera.
- Co jakiś czas pobierz kopię: **Ustawienia → Pobierz kopię**.

## Pliki
| Plik | Co robi |
|---|---|
| `index.html`, `style.css`, `app.js` | aplikacja |
| `config.js` | adres skrytki |
| `sw.js` | działanie offline |
| `serwer/Code.gs` | kod skrytki do wklejenia w Google Apps Script |

Czcionka Inter: licencja SIL Open Font License 1.1.
