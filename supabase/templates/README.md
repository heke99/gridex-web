# Kontomejl för Gridex El

Filerna är avsedda för Gridex Webbs eget Supabase Auth-projekt. De checkas in som underlag för webbens konfiguration. En webbdriftsättning ändrar inga inställningar i Supabase.

| Funktion | Fil | Ämnesrad |
| --- | --- | --- |
| Confirm signup | confirmation.html | Bekräfta ditt konto hos Gridex El |
| Reset password | recovery.html | Välj ditt lösenord hos Gridex El |

Webben sätter `RedirectTo` till sitt HTTPS-ursprung följt av `/auth/confirm?next=…`. Båda mallarna förutsätter att den frågesträngen redan finns. Registrering, omskick, glömt lösenord och den första inbjudan till kund eller personal använder dessa adresser. Kontrollera webbplatsadress och tillåtna returer i Auth innan ändring. Laddportalen, partners och andra projekt med en annan returadress eller PKCE-behandling behöver sina egna mallar. Om andra klienter delar projekt måste deras returer stödjas innan en gemensam mall ändras.

Säkerhetskopiera befintliga mallar, ämnen och returinställningar. Kontrollera den verifierade avsändaren, SMTP och att länkspårning är avstängd. Prova mot en isolerad inkorg. Kontrollera att mottagaren kan logga in, att kund och personal når rätt sida och att en förbrukad länk leder till ny begäran. Vid avvikelse återställ tidigare mallar och inställningar. Dela inga riktiga engångslänkar eller SMTP-uppgifter i testprotokoll.
