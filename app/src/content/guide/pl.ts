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
    id: 'agents', title: 'Serwery i agenci',
    md: `Agent to mały program na serwerze. Sam wysyła dane do CMD; CMD nie łączy się z serwerem i nie wysyła mu poleceń.

**Co zainstalować:**

| Co masz | Jak podłączyć |
|---|---|
| Zwykły serwer, laptop, PC | agent na tej maszynie |
| Proxmox, przełącznik, iDRAC / iLO, na których nie chcesz nic instalować | jeden agent-**kolektor** w małym kontenerze; resztę czyta przez sieć |
| Proxmox, na którym można instalować | agent na samym hoście: widać też dyski i wentylatory |`,
    children: [
      { id: 'agents-install', title: 'Instalacja', md: `Jedno polecenie na serwerze, jako root.

1. **Ustawienia → Agenci → Dodaj serwer.** Podaj, co to jest i gdzie stoi. Dla kontenera, który ma czytać pozostały sprzęt, zaznacz „Kolektor”.
2. Naciśnij „Pobierz polecenie” i uruchom je na serwerze jako root:

\`\`\`bash
curl -fsSL {hub}/install | sh -s -- --token cmd-enrol-…
\`\`\`

3. Na końcu instalator pisze **DONE** i co działa. Serwer od razu pojawia się w Infrastrukturze.

W czystym Debianie nie ma curl: \`apt install curl\`.

**Co dzieje się w środku.** Serwer pobiera agenta z huba, wymienia zaproszenie na własny token i certyfikat, uruchamia prywatny kanał (WireGuard) i wysyła pierwszy zrzut. Potem zrzut idzie co godzinę, a wskaźniki co 30 sekund.` },
      { id: 'agents-collector', title: 'Proxmox, przełącznik i iDRAC przez sieć', md: `Wystarczy jeden kolektor na lokalizację. Po instalacji otwórz stronę lokalizacji (link u góry Inwentarza) → **Źródła → Dodaj** i podaj adres, login i hasło.

- **Proxmox** — użytkownik z rolą PVEAuditor.
- **Przełącznik** — SNMP community do odczytu albo SNMPv3.
- **iDRAC / iLO** — użytkownik tylko do odczytu; w starszych włącz IPMI over LAN.

Hasło może otworzyć tylko ten kolektor. Nie umie niczego zmienić na sprzęcie.` },
      { id: 'agents-update', title: 'Aktualizacja', md: `Gdy hub ma nowszego agenta, widać to w **Ustawienia → Agenci**. Na serwerze jako root:

\`\`\`bash
/usr/local/bin/cmd-agent-update
\`\`\`

Token i ustawienia zostają. Sprawdzanie raz na dobę: \`/usr/local/bin/cmd-agent-update --auto on\`. Domyślnie wyłączone: z nim hub decyduje, co działa na serwerze jako root.` },
      { id: 'agents-repair', title: 'Naprawa połączenia lub zmiana huba', md: `Pobierz nowe polecenie w **Ustawienia → Agenci** i uruchom je ponownie na tym samym serwerze. Ustawienia zostaną, a rejestracja się powtórzy, jeśli hub jest inny albo serwer był odwołany.` },
      { id: 'agents-remove', title: 'Usunięcie', md: `Jedno polecenie usuwa wszystko, co zainstalował CMD. Na serwerze jako root:

\`\`\`bash
/opt/cmd-agent/install.sh --uninstall
\`\`\`

Znika wszystko, co zainstalował CMD: agent, wskaźniki, czujniki, prywatny kanał, klucz terminala. Monitoring sprzed CMD zostaje.

Potem odwołaj serwer w **Ustawienia → Agenci**.` },
    ],
  },
  {
    id: 'setup', title: 'Konfiguracja lokalizacji',
    md: `**Setup → Lokalizacja** prowadzi przez pięć kroków. Przegląd oznacza każdy krok: zielony znacznik — gotowe, żółte kółko — coś zostało, czerwony krzyżyk — coś jest ustawione, ale nie działa.

Nic nie trzeba robić od razu: CMD działa z samym Proxmoxem. Każdy kolejny krok dodaje bloki i schematy.

Zmiany są zapisywane w bazie ponad \`site.json\` i działają od razu — bez restartu. „Przywróć z pliku” cofa zmiany sekcji.`,
    children: [
      { id: 'setup-sources', title: '1. Źródła danych', md: `**Proxmox API** — kontenery i VM, zasilanie, kopie, zadania. Bez niego CMD wie niewiele.

**Prometheus** (lub VictoriaMetrics) — wykresy CPU, pamięci, dysków i sieci oraz alerty. Wymaga node_exporter na hoście.

**Loki** — logi. **Alertmanager** — dokąd trafiają alerty.

Adresy ustawia się na dole strony lokalizacji. „Ustawione, ale nie odpowiada” oznacza zły adres, zamknięty port lub zły klucz — otwórz adres z maszyny CMD (\`curl\`), aby zobaczyć błąd.` },
      { id: 'setup-modules', title: '2. Moduły', md: `Moduł to blok danych: dyski, półka, przełącznik, przepływy, UPS itd.

- **działa** — włączony i dane przychodzą;
- **włączony, brak danych** — brakuje kolektora: rozwiń „Jak zdobyć dane”, tam jest gotowe polecenie;
- **dane są — można włączyć** — przełącznik od razu włączy bloki;
- **wyłączony** — nie jest odpytywany, bloki są ukryte.

Wyłączanie zbędnych modułów to mniej zapytań i brak pustych kart.` },
      { id: 'setup-hardware', title: '3. Sprzęt na schemacie', md: `Aby serwer, półka lub przełącznik zostały narysowane z dyskami, portami i wentylatorami, potrzebują **szablonu** (modelu) i **etykiety w metrykach**.

1. Kliknij „Dodaj” i wybierz szablon — np. „Dell PowerEdge R630”.
2. W polu **instance** wpisz nazwę serwera w Prometheus (jak w \`node_uname_info\`).
3. Dla półki dyskowej podaj slot serwera z zewnętrznym kontrolerem SAS — od niego rysowany jest kabel.

Czerwona karta — brak szablonu; żółta — szablon jest, ale brak danych dla etykiety: sprawdź instance.` },
      { id: 'setup-network', title: '4. Sieć', md: `**Urządzenia sieciowe** — router, punkty dostępu, NAS: nazwa, IP i MAC. Po MAC porty przełącznika i adresy w przepływach dostają nazwy.

**Brama** — gdy routerem jest kontener lub VM: jego numer, adresy w sieciach i SSH dla zakładki Firewall.

**Strony** — domena publiczna → kontener/VM i port; z nich powstaje strona Architecture.

**Nazwy portów** — własne podpisy portów w tabelach przepływów (np. 8123 → Home Assistant).` },
      { id: 'setup-extras', title: '5. Dodatkowe', md: `**Prąd** — cena za kWh; karta Zasilanie zacznie liczyć pieniądze, nie tylko kWh.

**Własne kafelki** — kafelek na Dashboardzie z dowolnego zapytania PromQL: nazwa, zapytanie, jednostka i progi żółty i czerwony.

**Kontenery i VM usługowe** — gdzie działają Prometheus, Grafana i sam CMD; do linków i schematu.` },
    ],
  },
  {
    id: 'settings', title: 'Ustawienia i role',
    md: `Motyw, styl, paleta, język (zapisywany dla użytkownika). Użytkownicy i zaproszenia, powiadomienia Telegram i Discord.

**Agenci** (admin) — serwery, które raportują do CMD same. Więcej: [Serwery i agenci](#agents).

**Role:** viewer — tylko podgląd; editor — edytuje inwentarz, wiki, alerty; admin — wszystko, łącznie z usuwaniem, zasilaniem, skryptami, terminalem.`,
  },
  {
    id: 'faq', title: 'Rzeczy nieoczywiste',
    md: `- **Urządzenia nie ma w Infrastrukturze** — wyłączone „W monitoringu” albo brak szablonu.
- **Urządzenie jest czerwone w widoku szafy** — nachodzi na inne.
- **Serwer widać z przodu i z tyłu** — szablony serwerów i półek są zawsze na całą głębokość.
- **Brak przycisków zasilania przy CT 100 i CT 140** — to brama i sam CMD, nie wyłącza się ich stąd.
- **Zniknął blok na Dashboard** — moduł wyłączony w Instalacji albo brak danych w Prometheus.
- **„Wykryte” znowu proponuje to samo** — naciśnij „Pomiń”, inaczej wróci.
- **Krok Setup jest żółty, choć wszystko działa** — kliknij „Sprawdź ponownie”: stan liczony jest przy otwarciu strony.
- **Źródło „ustawione, ale nie odpowiada”** — otwórz adres z maszyny CMD przez curl: najczęściej port jest zamknięty lub klucz zły.
- **Serwer agenta nie ma bloku Proxmox** — uruchom na nim sudo cmd-agent-setup-proxmox: utworzy token tylko do odczytu i zasilania gości i otworzy 8006 tylko dla tunelu CMD.
- **Mapa nie jest pierwszym ekranem** — mapa jest dla CMD i co najmniej jednego agenta. Aby pokazać ją bez agentów: Ustawienia → Moduły.
- **Jak CMD dostaje dane z serwera agenta** — serwer raportuje sam, CMD się z nim nie łączy. Wyjątek to Proxmox serwera: CMD łączy się z nim tylko przez tunel i tylko tokenem do odczytu i zasilania gości.`,
  },
]

export default guide
