export const areas = [
  {
    code: 'SE1', city: 'Luleå', slug: 'lulea',
    lead: 'För en elvärmd villa i Luleå väger vinterpriset ofta tyngre än sommaren. Se dagens spotpris i SE1 och jämför med de månader då du använder mest el.',
    heading: 'Vad betyder vinterförbrukningen för årskostnaden?',
    example: 'Anta att du använder 2 000 kWh i januari och 400 kWh i juli. En prisskillnad på 10 öre/kWh motsvarar då 200 kr i januari och 40 kr i juli. Multiplicera varje månads förbrukning med månadens avtalade pris innan du summerar året.',
  },
  {
    code: 'SE2', city: 'Umeå', slug: 'umea',
    lead: 'Umeå ligger i SE2. Jämför dagens spotpris med din egen förbrukning och se hur en fast avgift påverkar priset per kWh i en lägenhet.',
    heading: 'Hur mycket betyder månadsavgiften i en lägenhet?',
    example: 'Vid 2 400 kWh per år kostar en månadsavgift på 40 kr totalt 480 kr per år. Det motsvarar 20 öre/kWh utöver energipriset. Om du flyttar från Luleå till Umeå behöver du också byta från SE1 till SE2 när du följer priset.',
  },
  {
    code: 'SE3', city: 'Stockholm', slug: 'stockholm',
    lead: 'Stockholm och Göteborg hör till SE3. De har samma spotpris för en given kvart, men två hushåll kan få olika kostnader beroende på avtal och tidpunkt för elanvändningen.',
    heading: 'Vad betyder tidpunkten för elbilsladdning?',
    example: 'Om du med kvartspris flyttar 20 kWh laddning till kvartar med i snitt 30 öre/kWh lägre pris skiljer det 6 kr för energin. Jämför även nätavgiften om flera stora laster startar samtidigt. Med månadspris ger samma flytt ingen direkt skillnad i priset per kWh den månaden.',
  },
  {
    code: 'SE4', city: 'Malmö', slug: 'malmo',
    lead: 'Malmö och Lund ligger i SE4. Följ dagens spotpris i södra Sverige och se varför ett svenskt genomsnitt kan ge en missvisande bild av din kostnad.',
    heading: 'Hur jämför du SE4 och SE3 för två fastigheter?',
    example: 'Anta att en fastighet i Malmö och en i Göteborg använder 500 kWh var under samma period. Om det förbrukningsvägda spotpriset är 12 öre/kWh högre i SE4 blir skillnaden 60 kr. Prisskillnaden kan gå åt båda håll. Kontrollera nätavgiften för varje adress separat.',
  },
] as const
