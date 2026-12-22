import type { GuideNode } from './types'

const guide: GuideNode[] = [
  {
    id: 'start', title: 'Od czego zacząć',
    md: `CMD to panel sterowania domowym laboratorium: Proxmox, sieć, sprzęt, kopie zapasowe i dokumentacja w jednym miejscu.

**Pierwsza konfiguracja, po kolei:**
1. **Instalacja** — sprawdź, czy dane przychodzą: agenty, źródła, magazyn metryk. Czego brakuje — tam jest napisane, co doinstalować.
2. **Inwentarz** — dodaj lokalizację → szafę → urządzenia. Z inwentarza rysowany jest widok szafy i schemat w Infrastrukturze.
3. **Ustawienia** — język, motyw, użytkownicy i role.
4. **Dashboard** — potem wypełnia się sam.

**Jak to się łączy:**
\`\`\`
Instalacja (site.json) ── moduły, strony, sieci ──► Dashboard, Sieć, Architektura
Inwentarz ── lokalizacja → szafa → urządzenie → interfejs → kabel
             └─ urządzenie „w monitoringu” + szablon ──► schemat Infrastruktury
Magazyn metryk / Loki ──► wykresy, alerty, logi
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
      { id: 'inventory-rack', title: 'Szafa', md: `Szafa stoi w lokalizacji, wysokość 1–48U. Kliknij ją w drzewie: zamiast listy urządzeń otworzy się sama szafa, z przodu i z tyłu, narysowana według szablonów. Kliknij lokalizację, aby wrócić do listy jej urządzeń.

Urządzenie można **przeciągnąć myszą** na inną jednostkę, a wąskie pudełko (mini-PC, domowy router, mały switch) — wzdłuż półki: w jednej jednostce zmieści się kilka. Zajęte miejsce nie zostanie przyjęte.

Niżej jest miejsce **„Obok szafy”**: serwery Tower, komputery i wszystko bez pozycji.` },
      { id: 'inventory-device', title: 'Urządzenie', md: `Najważniejsze pola:
- **Nazwa** — podpis na schemacie. **Identyfikator** — łacinką, unikalny (\`r610\`).
- **Szablon** — model z listy: daje rysunek z przodu i z tyłu oraz wysokość w U. Brak modelu — zostaw puste, będzie prosty blok.
- **Szafa** — do wyboru są tylko szafy z wybranej lokalizacji.
- **Pozycja** — lista jednostek szafy. Widać, kto gdzie stoi; wybrać można tylko wolne miejsce o odpowiedniej wysokości. Nie wybrano — urządzenie stoi obok szafy.
- **Strona** — puste dla serwerów i półek (na całą głębokość). „Przód” — dla switcha lub patch panelu: z tyłu tej samej jednostki może wtedy stać coś jeszcze.
- **W monitoringu** — urządzenie pojawi się w Infrastrukturze i na Dashboard.

Serwer Tower i PC nie potrzebują pozycji: stoją obok.

**Kolumny tabeli** można przestawiać: przeciągnij nagłówek albo naciśnij na nim Shift i strzałkę. Kolejność zostaje w tej przeglądarce.` },
      { id: 'inventory-ports', title: 'Interfejsy i kable', md: `W karcie urządzenia: **Interfejsy** — porty (eno1, iDRAC) z MAC i IP. **Połącz** — kabel między dwoma portami.

MAC jest ważny: po nim CMD rozpoznaje urządzenie na porcie switcha.` },
      { id: 'inventory-patch', title: 'Patch panel', md: `Dodaj urządzenie z rolą „patch panel” i szablonem: 24 lub 48 portów, połówkowy na 12, światłowodowy na 24.

Każdy port ma dwie strony. **Przód** — patchcord do switcha, **tył** — przewód w ścianie lub kabel do serwera. W karcie panelu kliknij port i podłącz każdą stronę.

CMD przechodzi przez panel na wylot: przy serwerze widać nie tylko „port 5 panelu”, ale i port switcha za nim.` },
      { id: 'inventory-discovery', title: 'Co zapisuje się samo', md: `Dyski, porty sieciowe i kable, które CMD widzi na porcie switcha, trafiają do karty urządzenia same. Każdy wpis jest w dzienniku i można go cofnąć.

Czego CMD nie robi: niczego nie usuwa, nie zmienia pól, które poprawiono ręcznie, i nie rusza kabli dodanych przez ciebie. Dysk niewidoczny od trzech dni jest oznaczany jako wyjęty, ale tylko gdy sam serwer jest w tym czasie odczytywany.

**Nowe urządzenie** (serwer, półka, switch, UPS) pojawia się na górze strony. Kliknij „Ustaw” i podaj, gdzie stoi.` },
      { id: 'inventory-editor', title: 'Edytor szablonów', md: `**Inwentarz → Szablony → ołówek** otwiera rysunek modelu.

- Kilka elementów zaznaczysz klikając z Shift albo ramką. Przesuwają się razem, strzałki przesuwają dokładnie.
- Przeciągnij róg — rozmiar, z Shift — rozciągnij.
- **Edytuj ciemne ramki** — podkład pod portami staje się zwykłym elementem: można go przesunąć, rozciągnąć lub usunąć.
- **Na środek panelu**, **W jednej linii**, **Krycie elementu** — dla zaznaczonych.
- Ctrl+C, Ctrl+V, Ctrl+D — kopia, Ctrl+Z — cofnij.

„Usuń zapisany” przywraca rysunek z dystrybucji.` },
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
    md: `**Alerty** — co jest nie tak w tej chwili. CMD sam co 15 sekund porównuje wskazania z regułami; osobny Prometheus nie jest potrzebny. Dopóki nie ma reguł, lista jest pusta, nawet gdy coś się zepsuło.

**Utworzenie reguły:**
- na karcie urządzenia: włącz ping i kliknij „Gdy nie odpowiada”;
- tutaj: przycisk **Reguła** i gotowy szablon (procesor, pamięć, dysk, „źródło milczy”).

Reguła ma próg i czas. Gdy warunek trwa dłużej, reguła się uruchamia; gdy minie, alert znika sam.

**Wiadomości do Telegrama lub Discorda** przychodzą, gdy kanał jest skonfigurowany (**Ustawienia → Powiadomienia**) i zaznaczony w regule. Bez tego alert widać tylko tutaj.

**Zdarzenia serwera** („Co się działo” na jego stronie) to historia, a nie alarm: dysk zniknął, wyjęto kabel, pojawiła się nowa karta. Przysyła je agent, reguły nie są potrzebne.

- **Metryki** — kto przysyła wskazania: „down” znaczy, że źródło nie odpowiedziało.
- **Logi** — strumień logów kontenerów CMD na żywo.`,
  },
  {
    id: 'backups', title: 'Kopie zapasowe',
    md: `Kopie kontenerów i VM ze wszystkich Twoich Proxmoxów oraz zrzuty bazy CMD.

**Kalendarz** pokazuje rok: kolumna to tydzień, wiersz to dzień tygodnia. Im pełniejszy kolor, tym więcej kopii; czerwona ramka oznacza błąd. Kliknij dzień, a niżej zostaną jego kopie. Normalnie każda maszyna ma kopię nie starszą niż doba.

**Własne kopie** są wyłączone, dopóki ich nie włączysz. Potem dodaj plan: maszyny, magazyn, dni, godzina, ile kopii trzymać. CMD usuwa tylko kopie tego samego planu. Innych zadań i kopii nie rusza.

Konto CMD w Proxmox potrzebuje uprawnień VM.Backup i Datastore.AllocateSpace. Na kolektorze niczego nie trzeba włączać. Zakaz kopii z samej maszyny: \`/usr/local/bin/cmd-agent backups off\`.

Przywracanie — w samym Proxmox, jak zwykle. **Zrzut bazy teraz** (admin) od razu zapisuje bazę CMD.`,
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
    md: `Agent to mały program na serwerze. Sam wysyła dane do CMD; CMD nie łączy się z serwerem. Agent sam pyta huba, czy jest coś do zrobienia. Takich rzeczy są trzy: obroty wentylatorów, kopia Proxmox i aktualizacja samego agenta, a każdą włącza administrator CMD.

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

**Co dzieje się w środku.** Serwer pobiera agenta z huba, wymienia zaproszenie na własny token i certyfikat, uruchamia prywatny kanał (WireGuard) i wysyła pierwszy zrzut. Potem zrzut idzie co godzinę, a wskaźniki co 5 sekund.` },
      { id: 'agents-collector', title: 'Proxmox, przełącznik i iDRAC przez sieć', md: `Wystarczy jeden kolektor na lokalizację. Po instalacji otwórz **Ustawienia → Źródła → Dodaj źródło** i podaj adres, login i hasło.

- **Proxmox** — użytkownik z rolą PVEAuditor.
- **Przełącznik** — SNMP community do odczytu albo SNMPv3. Aby zmieniać porty z CMD, dodaj community do zapisu.
- **iDRAC / iLO** — użytkownik tylko do odczytu; aby włączać serwer i sterować wentylatorami, administrator. W starszych włącz IPMI over LAN.

Hasło może otworzyć tylko ten kolektor. Niczego nie zmienia na sprzęcie, dopóki administrator CMD o to nie poprosi: wentylatory w **Podłączenie → Moduły**, kopie na stronie **Kopie zapasowe**, port na stronie przełącznika, zasilanie na stronie serwera. Zakaz z samej maszyny: \`/usr/local/bin/cmd-agent fans off\`, tak samo \`backups\`, \`ports\` i \`bmc-power\`.` },
      { id: 'agents-switch', title: 'Przełącznik: porty i konsola', md: `Otwórz przełącznik w **Infrastrukturze** i kliknij port w tabeli.

**Ustawienia portu:** nazwa, VLAN, włączony lub nie, zasilanie PoE. Kliknij **Zastosuj**: kolektor przekaże to przełącznikowi w kilka sekund, a CMD pokaże odpowiedź. Potrzebne są community do zapisu i agent kolektora 0.8.0 lub nowszy.

Portu, przez który sam CMD widzi przełącznik, nie da się wyłączyć: przełącznik byłby nieosiągalny.

**Konsola** otwiera wiersz poleceń przełącznika przez SSH lub telnet. Ma ją administrator, gdy włączony jest moduł „Terminal”. Login i hasło wpisuje się w oknie, nigdzie nie są zapisywane. Wybieraj SSH; telnet wysyła hasło otwartym tekstem i jest tylko dla starych modeli.

Niektóre przełączniki zapominają zmiany po restarcie. Zapisz je w konsoli, na HP poleceniem \`write memory\`.` },
      { id: 'agents-power', title: 'Serwer padł: włącz go z CMD', md: `Gdy pada serwer, pada też agent na nim. iDRAC / iLO to osobny komputer na płycie i działa, dopóki jest prąd.

1. Dodaj iDRAC / iLO w **Ustawienia → Źródła** i wskaż, w którym jest serwerze.
2. Musi go czytać kolektor **na innej maszynie**, która widzi ten iDRAC.
3. Na stronie serwera pojawi się **Zasilanie serwera**: włącz, uruchom ponownie, wyłącz.

**Włączaj samodzielnie** — CMD włączy serwer po 5 minutach ciszy, jeśli iDRAC mówi, że jest wyłączony, nie częściej niż raz na godzinę. Serwer wyłączony w CMD pozostanie wyłączony.

Dopóki agent odpowiada, iDRAC odpoczywa: CMD tylko od czasu do czasu sprawdza, czy login działa.

**Jeśli iDRAC jest widoczny z internetu,** zezwól w jego ustawieniach na logowanie tylko z adresu kolektora (IP filtering). W sieci centrum danych nic nie trzeba zmieniać.` },
      { id: 'agents-update', title: 'Aktualizacja', md: `Gdy hub ma nowszego agenta, widać to w **Ustawienia → Agenci**. Kliknij **Aktualizuj**: serwer sam pobierze nową wersję z huba, zwykle w minutę. Token i ustawienia zostają.

Agent starszy niż 0.7.0 nie zna jeszcze tego przycisku. Zaktualizuj go raz na samym serwerze, jako root:

\`\`\`bash
/usr/local/bin/cmd-agent-update
\`\`\`

Zakaz aktualizacji z huba: \`/usr/local/bin/cmd-agent update off\`. Samodzielne sprawdzanie raz na dobę: \`/usr/local/bin/cmd-agent-update --auto on\`.` },
      { id: 'agents-logic', title: 'Kto mówi o serwerze: iDRAC czy system', md: `Serwer może mieć dwa źródła wiedzy. **iDRAC, iLO** i podobne to osobny mały komputer na płycie: widzi sprzęt nawet przy wyłączonym systemie. **Agent w systemie** wie to, czego iDRAC nie widzi: pule, kontenery, obciążenie.

CMD bierze każdą wartość tylko z jednego miejsca, więc nic się nie powtarza:

| Co | Najpierw | Gdy go nie ma |
|---|---|---|
| temperatura, wentylatory, zasilanie | iDRAC / iLO przez sieć | czujniki w systemie |
| dyski i ich stan | kto widzi sam dysk | drugi dodaje to, czego brakuje |
| procesor, pamięć, pule, kontenery | system | — |

**Jak są czytane.** W jednej sieci kolektor pyta iDRAC przez Redfish (HTTPS, port 443), stare modele przez IPMI (UDP 623). Gdy serwer jest w innej sieci, kolektor stoi tam, czyta na miejscu i wysyła do huba gotowe liczby chronionym kanałem. Hasło iDRAC i sam protokół nie opuszczają tamtej sieci. Agent na samym serwerze pyta kontroler od środka, bez loginu i sieci.

**Po co iDRAC, skoro jest agent:** aby widzieć sprzęt przy wyłączonym systemie, dyski za kontrolerem RAID i sterować wentylatorami. Jeśli to niepotrzebne, wystarczy agent.` },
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

**VictoriaMetrics** — magazyn metryk, instalowany razem z CMD: wykresy CPU, pamięci, dysków i sieci oraz alerty. Zamiast niego można podać własny Prometheus.

**Loki** — logi. **Alertmanager** — dokąd trafiają alerty.

Adresy ustawia się na dole strony lokalizacji. „Ustawione, ale nie odpowiada” oznacza zły adres, zamknięty port lub zły klucz — otwórz adres z maszyny CMD (\`curl\`), aby zobaczyć błąd.` },
      { id: 'setup-modules', title: '2. Moduły', md: `Moduł to coś, co CMD potrafi pokazać lub zrobić. Są w czterech grupach:

- **Sprzęt** — nic nie trzeba włączać: czujniki, dyski, półki i porty przełącznika pojawiają się, gdy odpowie agent lub źródło. Obok napisano, kto je przysyła. Tu włącza się też **sterowanie wentylatorami**: lista serwerów, każdy z własnym przełącznikiem. Kontroler bez sprawdzonego polecenia nie ma przełącznika.
- **Sieć i strony** — dane zbierane są na bramie. Rozwiń „Jak zdobyć dane”, tam jest gotowe polecenie.
- **Usługi zewnętrzne** — Cloudflare i ZeroTier, potrzebne są klucze.
- **Działania** — terminal, skrypty, zapora. Domyślnie wyłączone: tu CMD zmienia coś na serwerach.` },
      { id: 'setup-hardware', title: '3. Sprzęt na schemacie', md: `Aby serwer, półka lub przełącznik zostały narysowane z dyskami, portami i wentylatorami, potrzebują **szablonu** (modelu) i **etykiety w metrykach**.

1. Kliknij „Dodaj” i wybierz szablon — np. „Dell PowerEdge R630”.
2. W polu **instance** wpisz nazwę serwera w magazynie metryk (jak w \`node_uname_info\`).
3. Dla półki dyskowej podaj slot serwera z zewnętrznym kontrolerem SAS — od niego rysowany jest kabel.

Czerwona karta — brak szablonu; żółta — szablon jest, ale brak danych dla etykiety: sprawdź instance.` },
      { id: 'setup-network', title: '4. Sieć', md: `**Urządzenia sieciowe** — router, punkty dostępu, NAS: nazwa, IP i MAC. Po MAC porty przełącznika i adresy w przepływach dostają nazwy.

**Brama** — gdy routerem jest kontener lub VM: jego numer, adresy w sieciach i SSH dla zakładki Firewall.

**Strony** — domena publiczna → kontener/VM i port; z nich powstaje strona Architecture.

**Nazwy portów** — własne podpisy portów w tabelach przepływów (np. 8123 → Home Assistant).` },
      { id: 'setup-extras', title: '5. Dodatkowe', md: `**Prąd** — cena za kWh; karta Zasilanie zacznie liczyć pieniądze, nie tylko kWh.

**Własne kafelki** — kafelek na Dashboardzie z dowolnego zapytania PromQL: nazwa, zapytanie, jednostka i progi żółty i czerwony.

**Kontenery i VM usługowe** — gdzie działają magazyn metryk, Grafana i sam CMD; do linków i schematu.` },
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
- **Zniknął blok na Dashboard** — moduł wyłączony w Instalacji albo brak danych w magazynie metryk.
- **Dwa kable „do panelu” zamiast jednego** — tak ma być: port patch panelu ma dwie strony, każda ze swoim kablem.
- **Krok Setup jest żółty, choć wszystko działa** — kliknij „Sprawdź ponownie”: stan liczony jest przy otwarciu strony.
- **Źródło „ustawione, ale nie odpowiada”** — otwórz adres z maszyny CMD przez curl: najczęściej port jest zamknięty lub klucz zły.
- **Serwer agenta nie ma bloku Proxmox** — uruchom na nim sudo cmd-agent-setup-proxmox: utworzy token tylko do odczytu i zasilania gości i otworzy 8006 tylko dla tunelu CMD.
- **Mapa nie jest pierwszym ekranem** — mapa jest dla CMD i co najmniej jednego agenta. Aby pokazać ją bez agentów: Ustawienia → Moduły.
- **Jak CMD dostaje dane z serwera agenta** — serwer raportuje sam, CMD się z nim nie łączy. Wyjątek to Proxmox serwera: CMD łączy się z nim tylko przez tunel i tylko tokenem do odczytu i zasilania gości.`,
  },
]

export default guide
