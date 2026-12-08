import type { GuideNode } from './types'

const guide: GuideNode[] = [
  {
    id: 'start', title: 'Od czego zacząć',
    md: `CMD to panel sterowania domowym laboratorium: Proxmox, sieć, sprzęt, kopie zapasowe i dokumentacja w jednym miejscu.

**Pierwsza konfiguracja, po kolei:**
1. **Instalacja** — sprawdź, czy CMD znalazł Proxmox, Prometheus i Loki. Czego brakuje — tam jest napisane, co doinstalować.
2. **Inwentarz** — dodaj lokalizację → szafę → urządzenia. Z inwentarza rysowany jest widok szafy i schemat w Infrastrukturze.
3. **Ustawienia** — język, motyw, użytkownicy i role.
4. **Dashboard** — potem wypełnia się sam.

**Jak to się łączy:**
\`\`\`
Instalacja (site.json) ── moduły, strony, sieci ──► Dashboard, Sieć, Architektura
Inwentarz ── lokalizacja → szafa → urządzenie → interfejs → kabel
             └─ urządzenie „w monitoringu” + szablon ──► schemat Infrastruktury
Prometheus / Loki ──► wykresy, alerty, logi
Proxmox API ──► kontenery i VM, kopie zapasowe
\`\`\``,
  },
  {
    id: 'inventory', title: 'Inwentarz',
    md: `Inwentarz to ewidencja całego sprzętu, jak w NetBox. Po lewej — drzewo **lokalizacji i szaf**, po prawej — tabela urządzeń z wyszukiwaniem po nazwie, numerze seryjnym, MAC i IP.

**Kolejność dodawania:** lokalizacja → szafa → urządzenie. Interfejsy, komponenty i kable dodaje się w karcie urządzenia.`,
    children: [
      { id: 'inventory-location', title: 'Lokalizacja', md: `Miejsce: mieszkanie, biuro, pokój. Lokalizacje można zagnieżdżać (budynek → pokój) polem „Należy do”.

Przykład: **Bochum** (rodzaj „pomieszczenie”).` },
      { id: 'inventory-rack', title: 'Szafa', md: `Szafa stoi w lokalizacji, wysokość 1–48U. Ikona szafy w drzewie otwiera **widok szafy**: przód i tył, urządzenia narysowane według szablonów.

W widoku szafy urządzenie można **przeciągnąć myszą** na inną jednostkę. Po prawej jest miejsce **„Obok szafy”**: serwery Tower i PC tej lokalizacji bez szafy oraz urządzenia szafy bez pozycji. Przeciągnij stamtąd do szafy — pozycja zapisze się sama.` },
      { id: 'inventory-device', title: 'Urządzenie', md: `Najważniejsze pola:
- **Nazwa** — podpis na schemacie. **Identyfikator** — łacinką, unikalny (\`r610\`).
- **Szablon** — model z listy: daje rysunek z przodu i z tyłu oraz wysokość w U. Brak modelu — zostaw puste, będzie prosty blok.
- **Szafa i Pozycja, U** — najniższa jednostka. Łatwiej ustawić przeciąganiem.
- **Strona** — puste dla serwerów i półek (na całą głębokość). „Przód” — dla switcha lub patch panelu.
- **W monitoringu** — urządzenie pojawi się w Infrastrukturze i na Dashboard.
- **Numer seryjny** i **model** — po nich „Wykryte” dopasowuje znaleziony sprzęt.

Serwer Tower lub PC: podaj tylko lokalizację, bez szafy — pojawi się obok szafy.` },
      { id: 'inventory-ports', title: 'Interfejsy i kable', md: `W karcie urządzenia: **Interfejsy** — porty (eno1, iDRAC) z MAC i IP. **Połącz** — kabel między dwoma portami.

MAC jest ważny: po nim CMD rozpoznaje urządzenie na porcie switcha.` },
      { id: 'inventory-discovery', title: 'Wykryte', md: `CMD sam widzi dyski, kieszenie półki, kontenery Proxmox i adresy MAC na portach switcha. Zakładka **Wykryte** pokazuje, czego brakuje w inwentarzu lub co jest zapisane inaczej.

**Akceptuj** — zapisz w inwentarzu, **Pomiń** — nie proponuj więcej. Tryb „automatyczny” (admin) przyjmuje wszystko sam.` },
    ],
  },
  {
    id: 'infrastructure', title: 'Infrastruktura',
    md: `Schemat sprzętu z przodu i z tyłu z danymi na żywo: dyski, porty, zasilacze, wentylatory. Czerwone — było i zniknęło, szare — dawno niepodłączone. Najedź na element — podpowiedź.

**Skąd są urządzenia:** z inwentarza — z „W monitoringu”, szablonem i szafą. Dopóki inwentarz jest pusty — z \`site.json → rack\`.

Niżej — karty kontenerów i VM Proxmox: stan, IP, obciążenie, przyciski zasilania.`,
  },
  {
    id: 'dashboard', title: 'Dashboard',
    md: `Wszystko na jednym ekranie: stan węzła, KPI, obciążenie, temperatura, pamięć masowa, dyski, brama, strony.

Jeden przełącznik zakresu dla wszystkich wykresów. Sekcje można zwijać. Blok wyłączonego modułu jest ukryty — moduły włącza się na stronie **Instalacja**.

Własne kafelki (PromQL) dodaje się w **Instalacja → Własne wskaźniki**.`,
  },
  {
    id: 'network', title: 'Sieć',
    md: `Cztery zakładki:
- **Przepływy** — kto z kim łączy się przez bramę, ruch według sieci, bany.
- **Domain** — rekordy DNS Cloudflare, sprawdzanie stron i SSL.
- **Firewall** — reguły iptables, banlista, własne reguły.
- **VPN** — uczestnicy ZeroTier.

Nazwy sieci pochodzą z \`site.json → gateway.zones\`.`,
  },
  {
    id: 'events', title: 'Zdarzenia: alerty, metryki, logi',
    md: `- **Alerty** — co się teraz pali. Normalnie lista jest pusta. Można dodać własne reguły PromQL i wyciszenia.
- **Metryki** — cele Prometheus: „down” znaczy, że eksporter nie odpowiedział.
- **Logi** — strumień logów kontenerów CMD na żywo.`,
  },
  {
    id: 'backups', title: 'Kopie zapasowe',
    md: `Kopie kontenerów i VM (vzdump Proxmox) oraz zrzuty bazy CMD.

**Jak czytać:** na górze — podsumowanie: ostatnia kopia, liczba kopii i miejsce, kto ma starą kopię. Kalendarz pokazuje dni: kolor = ile kopii się wykonało, czerwona ramka — był błąd. Kliknij dzień, aby zobaczyć jego kopie.

Normalnie każdy kontener i VM ma kopię nie starszą niż doba. **Kopia teraz** (admin) uruchamia zrzut bazy CMD. Przywracanie — ręcznie.`,
  },
  {
    id: 'knowledge', title: 'Wiki i Dokumenty',
    md: `**Wiki** — własne artykuły w markdown (editor) i ten przewodnik. **Dokumenty** — pliki z podłączonych folderów; foldery tylko do odczytu edytuje się na miejscu.`,
  },
  {
    id: 'tools', title: 'Skrypty i terminal',
    md: `- **Skrypty** — bash i playbooki Ansible. Uruchamianie (admin) w osobnym kontenerze bez sekretów aplikacji, wynik na stronie.
- **Terminal** — SSH w przeglądarce. Maszyny dodaje się na stronie, każda może mieć własny klucz. Dziennik sesji — kto, dokąd, kiedy.`,
  },
  {
    id: 'site', title: 'Instalacja (site.json)',
    md: `Opis Twojej instalacji: włączone moduły, strony do sprawdzania, sieci bramy, własne kafelki Dashboard.

Na górze — co CMD znalazł i czego brakuje. Niżej — edytor (admin). Zmiany działają od razu.`,
  },
  {
    id: 'settings', title: 'Ustawienia i role',
    md: `Motyw, styl, paleta, język (zapisywany dla użytkownika). Użytkownicy i zaproszenia, powiadomienia Telegram i Discord.

**Agenci** (admin) — serwery, które raportują do CMD same. Tu także zaproszenie dla nowego serwera: token pokazujemy raz, obok gotowa komenda instalacji.

**Role:** viewer — tylko podgląd; editor — edytuje inwentarz, wiki, alerty; admin — wszystko, łącznie z usuwaniem, zasilaniem, skryptami, terminalem.`,
  },
  {
    id: 'faq', title: 'Rzeczy nieoczywiste',
    md: `- **Urządzenia nie ma w Infrastrukturze** — wyłączone „W monitoringu” albo brak szablonu.
- **Urządzenie jest czerwone w widoku szafy** — nachodzi na inne.
- **Serwer widać z przodu i z tyłu** — szablony serwerów i półek są zawsze na całą głębokość.
- **Brak przycisków zasilania przy CT 100 i CT 140** — to brama i sam CMD, nie wyłącza się ich stąd.
- **Zniknął blok na Dashboard** — moduł wyłączony w Instalacji albo brak danych w Prometheus.
- **„Wykryte” znowu proponuje to samo** — naciśnij „Pomiń”, inaczej wróci.`,
  },
]

export default guide
