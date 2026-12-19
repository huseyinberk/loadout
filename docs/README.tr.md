# loadout — Türkçe kılavuz

opencode için işe göre profil. Bir kere kurarsın. Sonra her oturumda hangi MCP tool'larının, skill'lerin, kuralların ve
izinlerin açık olacağı **yazdığın mesaja göre** kendiliğinden seçilir. Bütün takımların profilleri aynı repoda yan yana
durur. Takımlar birbirinin profillerini görür, kopyalar, üzerine ekler.

## Yapı

```
loadout/                 (şirket kopyası, örn. GitLab)
├── loadout.jsonc        şirket ayarı: takım nasıl bulunur (git e-posta / GitLab grubu)
├── shared/              herkesin aldığı ortak kurallar ve skill'ler
├── teams/<takım>/       team.jsonc (üyeler, takımın repoları) + profiles/ + skills/
└── core/  src/          hazır profiller ve kod
```

Bir oturumda katmanlar şu sırayla üst üste biner: **core → shared → takım → me (kişisel) → workspace**.

## Takımı nasıl buluyor?

1. `/loadout team x` ile elle seçtiysen o takım.
2. Değilse çalıştığın **repo** kime aitse o takım (`team.jsonc` içindeki `repos`).
3. Değilse **sen** hangi takımdaysan o takım: `git config user.email` → `members`, ya da GitLab grubun → `gitlab_groups`.
4. Hiçbiri tutmazsa `default_team`.

Kendini kontrol etmek için: `loadout whoami`.

## Kullanıcı olarak kurulum

```bash
git clone <şirketin loadout reposu> ~/loadout
cd ~/loadout && npm install && npm link
loadout init      # takımını bulur, opencode'a plugin'i ekler
loadout doctor
```

Sonra sadece `opencode` aç ve normal konuş.

- Cevabın ilk satırında seçilen profili görürsün: `🎒 investigate (signals: 5xx, order-api)`.
- Profil değiştirmek için mesaja `#uat` gibi bir etiket eklersin.
- Takım ayarlamak için de bir şey yapmana gerek yok. İstersen `/loadout` ile neyin seçildiğine bakarsın.

## Takımlar birbirinden nasıl alır?

```bash
loadout browse                                   # tüm takımlar ve profilleri
loadout browse payments/investigate              # bir profilin tamamı
loadout copy payments/investigate                # kişisel katmanına kopyala, düzenle
loadout copy payments/investigate --to search    # kendi takım klasörüne kopyala (sonra MR)
```

Kopyalamak yerine devralmak da mümkün. Profilin içine `extends: payments/investigate` yazarsan payments o profili
geliştirdikçe sen de yeni halini alırsın. Senin eklediklerin üstte kalmaya devam eder.

## Takım / profil değiştirmek

- Yeni takım klasörü: `loadout team new search`. Ardından `team.jsonc` ve profilleri düzenlenir, MR açılır.
- Yeni profil: `loadout profile new perf --team search`. Sadece kendin için: `--me`.
- Repo'nun CI'ında `loadout registry check` çalışır, bozuk profili merge'ten önce yakalar.
- `loadout which -p "ilk mesaj"` opencode açmadan hangi profilin neden seçileceğini gösterir.

Ayrıntılar: [README](../README.md) · [şirket kurulumu](organization.md) · [profil referansı](profiles.md)

## Kendine göre özelleştirme

Kişisel her şey `~/.config/loadout` içinde durur ve bu repoya hiçbir zaman gitmez:

- Bir profile kendi eklemelerin → `me/profiles/<profil>.md`
- Sana özel profil ya da skill → `me/profiles/`, `me/skills/`
- Kendi projelerin için takım paketi → `teams/<ad>/` + `config.jsonc` içinde `match` kuralları
- Şirket takımları → şirketin GitLab kopyası

Repoya sadece herkesin işine yarayan şeyler girer. Repoyu da geliştiriyorsan bir kere `npm run guard:install` çalıştır, sonra
`.git/info/private-words` dosyasına asla gitmemesi gereken kelimeleri yaz. Bu kelimelerden birini ekleyen bir push reddedilir.
Ayrıntı: [customizing.md](customizing.md)
