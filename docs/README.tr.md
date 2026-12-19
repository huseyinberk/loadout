# loadout — Türkçe kısa kılavuz

opencode için işe göre profil. Bir kere kurarsın. Sonra her oturumda hangi MCP tool'larının, skill'lerin, kuralların ve
izinlerin açık olacağı **yazdığın mesaja göre** kendiliğinden seçilir. Takımın profilleri bir git reposunda durur ve
arka planda güncellenir.

## Kurulum

```bash
git clone https://github.com/huseyinberk/loadout.git
cd loadout && npm install && npm link
loadout init      # ~/.config/loadout oluşturur, opencode'a plugin'i ekler
loadout doctor    # her şey yolunda mı
```

## Takımını ekle

```bash
loadout team add payments git+ssh://git@gitlab.sirket.com/payments/loadout-pack.git#main \
  --match '~/work/payments-*/**,*gitlab.sirket.com*payments/*'
```

- Takımın reposunda ne varsa o takımın profilleri onlardır. Repo `profiles/`, `skills/` ve `mcp.json` içerir.
- Yeni takım paketine şablondan başla: `loadout pack init ./payments-loadout-pack`, sonra GitLab'a push et.
- Hangi takımın geçerli olacağına çalıştığın klasör ve git remote karar verir. Birden fazla takımda olabilirsin.

## Kendi ayarların

`~/.config/loadout/me/profiles/` içine bir profil dosyası koy. Mevcut profille aynı adı taşırsa onun üstüne eklenir,
yeni bir adsa yeni profil olur. Bu katman hangi takımda olursan ol geçerlidir.

```bash
loadout profile new hotfix --me
```

## Kullanım

Sadece `opencode` aç ve normal konuş.

- Cevabın ilk satırında hangi profilin seçildiğini görürsün: `🎒 investigate (signals: 5xx, order-api)`.
- Profil değiştirmek için mesaja `#uat` gibi bir etiket ekle.
- `/loadout` durumu gösterir. `/loadout team <ad>` o klasör için takımı değiştirir, `/loadout sync` paketi hemen günceller.
- Terminalde `loadout which -p "ilk mesajın"` hangi profilin neden seçileceğini gösterir.

Ayrıntılar: [README](../README.md), [profil referansı](profiles.md), [takım paketleri](team-packs.md).
