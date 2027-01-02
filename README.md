# oekaki-chat-neo 絵チャNEO

絵チャNEOは、Node.js、TypeScriptベースのお絵かきチャットツールです。
各々でサーバーを立てて好きに部屋を作れます。URLを共有すると、複数人がブラウザで同じ絵を描きながら会話できます。

## できること

- 部屋ごとのURLを作り、表示名だけで入室（アカウント登録は不要）
- [ShiPainterNEO](https://github.com/sakots/shiPainterNEO)と同じ描画ツールとレイヤーで、同じキャンバスに同時に描く
- 自分の操作だけを取り消す・やり直す
- 今の絵を、誰でも1枚のPNGに保存（画面の上の「保存」。保存したことは、会話の欄で全員に知らせる）
- 部屋の中での表示名付きチャットと、参加者の一覧
- 運営者による荒らしの追い出しと、荒らされた絵の復旧、参加者からの通報
- 途中入室・リロード・再接続をしても、サーバーを再起動しても、現在の絵の続きから描く

> [!WARNING]
> **誰もいない部屋は、24時間で絵もチャットも消えます。** 残したい絵は「保存」で保存してください。

## Windowsで使う

コマンドを打たずに、管理ウィンドウから起動できます。

1. [Node.js](https://nodejs.org/ja/download) 26以上を、Windows用のインストーラー（.msi）で入れます。
2. [最新のリリース](https://github.com/sakots/oekaki-chat-neo/releases/latest)のAssetsから `oekaki-chat-neo_vx.x.x.zip`（`x.x.x` は版の番号）をダウンロードし、「すべて展開」で好きな場所に展開します。
3. 展開したフォルダーの `start-windows.cmd` をダブルクリックします。「WindowsによってPCが保護されました」と出たら、「詳細情報」→「実行」を選びます。
4. 管理ウィンドウで公開する範囲と運営者の合言葉を決め、「起動」を押します。初回は必要な部品を入れるので、インターネット接続が必要です。
5. 表示されたURLの「管理画面」を開いて部屋を作り、部屋のURLを共有します。「このPCだけで開けます」と出るURLは、他の人には開けません。

- **止める:** 「停止」でサーバーを止め、「終了」で管理ウィンドウごと終えます。どちらも部屋の記録を保存してから止まります。一緒に開く黒い画面を閉じても終わります。
- **ウィンドウを閉じる:** サーバーは動き続けます。もう一度 `start-windows.cmd` を開くと、同じ管理ウィンドウに戻ります。
- **LANで使う:** 初回に「Windowsセキュリティ」の確認が出たら、プライベートネットワークでのNode.jsの通信を許可します。
- **設定:** `.env` に保存します。管理ウィンドウにない設定は、[設定](#設定)を見て `.env` に書きます。
- **更新:** 終了してから、[最新のリリース](https://github.com/sakots/oekaki-chat-neo/releases/latest)のZIPを別の場所に展開し、前のフォルダーの `.env` と `data` を移します。

## 準備

Windowsの管理ウィンドウを使わず、コマンドで動かすときの手順です。

Node.js 26.12（`mise.toml` の版）とpnpmが必要です。[最新のリリース](https://github.com/sakots/oekaki-chat-neo/releases/latest)のAssetsから `7z`・`tar.gz`・`zip` のどれか1つをダウンロードして展開し、そのフォルダーで実行します。

```bash
pnpm install
```

## 使い方

### 本番ビルドと起動

```bash
pnpm build
pnpm start
```

`http://127.0.0.1:3000/` を開き、「部屋を作る」を押します。部屋の名前（省略できます）と、一覧に出すかを決めて入室し、画面の上に出る部屋のURLを共有します。

### LANで使う

標準では、サーバーを動かしている端末からしか接続できません。別の端末から使うときは、待ち受けアドレスを変えて起動します。

```bash
HOST=0.0.0.0 pnpm start
```

起動時に表示される `http://192.168.x.x:3000/` のようなURLを、別の端末で開いてください。`127.0.0.1` のURLは別の端末からは開けません。つながらないときは、サーバー側のファイアウォールでポートが開いているか確かめてください。

### 設定

設定は `.env` に保存できます。`.env.example` をコピーして書き換え、サーバーを起動し直してください。

```bash
cp .env.example .env
chmod 600 .env   # 他のユーザーに合言葉を読まれないようにする
```

`.env` は `pnpm start` と `pnpm dev` で読み込みます。gitでは追跡しません。`HOST=0.0.0.0 pnpm start` のように起動時に指定した値は、`.env` より優先します。

| 環境変数 | 標準 | 内容 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 待ち受けアドレス |
| `PORT` | `3000` | 待ち受けポート |
| `MAX_CONNECTIONS` | `300` | サーバー全体の同時接続数 |
| `MAX_CONNECTIONS_PER_IP` | `20` | 1つのIPからの同時接続数 |
| `ADMIN_PASSWORD` | なし | 運営者の合言葉（12〜100文字）。指定すると、運営者だけが部屋を作れる。ある部屋への入室には要らない |
| `ROOM_LIFETIME_HOURS` | `24` | 誰もいない部屋の絵と会話を残す時間 |
| `MAX_MEMORY_MB` | `512` | 全部屋の絵・操作・会話に使うメモリ。達すると、部屋が消えて空くまで描けなくなる。Node.js自体の分は含まない |
| `DATA_DIR` | `data/` | 部屋の絵と会話を保存するフォルダー。[再起動と記録](#再起動と記録)を参照 |
| `TUNNEL` | なし | `tailscale` か `cloudflare`。[インターネットに公開する](#インターネットに公開する)ときに指定 |
| `ADDRESS_HEADER` | なし | 接続元のIPを読むヘッダー。リバースプロキシの後ろで動かすときに指定（例: `X-Forwarded-For`） |

トップページには部屋の一覧が出て、サーバーを開ける人は誰でも入れます。仲間内だけで使う部屋は、作るときに「トップページの一覧に出す」を外してください。URLを知っている人だけが入れます。LANで使うとき、通信は暗号化されません。

### 再起動と記録

部屋の絵・会話・取り消しの履歴と、入室禁止・通報を `data/` に保存し、次の起動で引き継ぎます。開いたままの画面は、サーバーが起動すると自動でつながり、続きを描けます。

- **止め方:** `Ctrl+C` か `kill` で止めると、すべてを保存してから終わります。停電や強制終了（`kill -9` など）では、直近の30秒ほどの分が消えることがあります。
- **期限:** 誰もいない部屋が消えるまでの24時間は、起動した時から数え直します。サーバーが止まっていた時間は数えません。
- **取り扱い:** `data/` には、参加者のIPと、本人を見分けるための合言葉が入っています。他の人に渡さないでください。gitでは追跡しません。
- **移す・控えを取る:** サーバーを止めてから、`data/` をまるごとコピーします。
- **v0.3.0より前の開発版から更新する:** キャンバスの大きさが変わったので、保存済みの部屋は最初の起動で消えます。入室禁止と通報は残ります。
- **すべて消す:** サーバーを止めてから、`data/` を削除します。
- 同じ `data/` で、2つのサーバーを同時に動かさないでください。互いの記録を上書きします。

### インターネットに公開する

自宅のPCから、独自ドメインもルーターの設定もなしで公開できます。HTTPSになり、自宅のIPは参加者に見えません。次のどちらかを選びます。

| | Tailscale Funnel | Cloudflare Quick Tunnel |
| --- | --- | --- |
| 向いている使い方 | 続けて公開する | すぐ試す、1回だけ集まる |
| アカウント | 必要（無料） | 不要 |
| URL | 変わらない | 起動するたびに変わる |
| 提供元の位置づけ | ベータ版。通信量に制限あり | 試験・開発用。稼働の保証なし、同時に約200接続まで |

1. 選んだほうのソフトを入れます。
   - Tailscale: [ダウンロード](https://tailscale.com/download)して、ログインします。Linuxでは `sudo tailscale set --operator=$USER` も実行します。
   - Cloudflare: [cloudflaredを入れます](#cloudflaredを入れる)。
2. `.env` に2行書きます。`HOST` は書きません。

   ```bash
   ADMIN_PASSWORD='12文字以上の推測できない合言葉'
   TUNNEL=tailscale   # または cloudflare
   ```

3. `pnpm start` で起動します。Tailscaleで初めて使うときは、表示されたURLを開いて公開を許可します。
4. 「公開URL」と「管理画面」が表示されたら、管理画面を開いて部屋を作り、部屋のURLを共有します。URLが使えるまで、少し時間がかかることがあります（Tailscaleの初回は最大10分）。

サーバーを終えると、公開も終わります。公開している間は、PCがスリープしないようにしてください。

### 独自ドメインで公開する

独自ドメインがあるときは、`TUNNEL` を使わず、次のどちらかで公開します。HTTPSの証明書は、どちらも自動で用意されます。自宅のPCで動かすなら、Cloudflare Tunnelを勧めます。

| | Cloudflare Tunnel | Caddy |
| --- | --- | --- |
| ルーターのポート開放 | 不要 | 80番と443番が必要 |
| 自宅のIP | 参加者に見えない | DNSから誰でも分かる |
| 自宅のIPが変わったとき | 影響なし | DNSの更新が必要 |
| IPv4を共有する回線（CGNATなど） | 使える | IPv4では基本的に使えない |

#### Cloudflare Tunnelを使う

「cloudflaredの使い方」の[固定のURLで公開する](#固定のurlで公開する)の手順で設定します。

#### Caddyを使う

1. ドメインのAレコードを自宅のIPに向け、ルーターで80番と443番をPCに転送します。3000番は外に開けないでください。
2. [Caddy](https://caddyserver.com/docs/install)を入れ、`Caddyfile` に次のように書いて動かします。

   ```text
   chat.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

3. `.env` に次のように書き、`pnpm start` で起動します。

   ```bash
   ADMIN_PASSWORD='12文字以上の推測できない合言葉'
   ADDRESS_HEADER=X-Forwarded-For
   ```

#### 公開する前に確かめる

- `TUNNEL` と `HOST` は、書かないか空にします。
- `ADMIN_PASSWORD` と `ADDRESS_HEADER` は、忘れても起動します。合言葉がないと、誰でも部屋を作れます。ヘッダーの指定がないと、全員が同じIPとみなされ、荒らしだけを入室禁止にできません。
- `https://chat.example.com/admin` で部屋を作り、スマートフォンのモバイル回線など、別の回線から入室します。管理画面から入った部屋でその人を追い出し、入り直せないことを確かめます。

### cloudflaredの使い方

`cloudflared` は、PCからCloudflareへ接続し、参加者の通信をその接続で絵チャNEOに届けるソフトです。PCの側から接続するので、ルーターの設定は要りません。使い方は2つあります。

| | すぐ試す（Quick Tunnel） | 固定のURLで公開する |
| --- | --- | --- |
| Cloudflareのアカウントとドメイン | 不要 | 必要 |
| URL | 起動するたびに変わる | 変わらない |
| `cloudflared` を動かすもの | 絵チャNEO | OS（常駐） |
| `.env` に書くもの | `TUNNEL=cloudflare` | `ADDRESS_HEADER=CF-Connecting-IP` |

2つの設定を混ぜないでください。固定のURLで公開するときに `TUNNEL` を書くと、別のURLでも公開されます。

#### cloudflaredを入れる

Debian・Ubuntu:

```bash
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install cloudflared
```

macOS（Homebrew）:

```bash
brew install cloudflared
```

Windowsと他のLinuxは、[ダウンロードのページ](https://developers.cloudflare.com/tunnel/downloads/)から入れます。Windowsでは、64ビット版のMSIを選びます。

新しいターミナルを開き、版が表示されれば準備は完了です。

```bash
cloudflared --version
```

#### すぐ試す

1. `.env` に次のように書きます。

   ```bash
   ADMIN_PASSWORD='12文字以上の推測できない合言葉'
   TUNNEL=cloudflare
   ```

2. `pnpm start` で起動します。`cloudflared` は一緒に起動するので、自分で動かす必要はありません。
3. `cloudflared` のログに続いて、次のように表示されます。

   ```text
   公開URL: https://xxxx-xxxx-xxxx.trycloudflare.com/
   管理画面: https://xxxx-xxxx-xxxx.trycloudflare.com/admin
   ```

4. 管理画面を開いて部屋を作り、部屋のURLを共有します。
5. 終えるときは、`Ctrl+C` でサーバーを止めます。公開も一緒に終わります。

途中で `cloudflared` が終了すると、5秒後に開き直します。このときURLが変わるので、新しいURLを共有し直してください。部屋の絵は残ります。

#### 固定のURLで公開する

Cloudflareの画面の項目名は、変わることがあります。違うときは[公式の手順](https://developers.cloudflare.com/tunnel/get-started/)を見てください。

1. [Cloudflareのアカウント](https://dash.cloudflare.com/sign-up)を作り、[ドメインを追加](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)します。他社で買ったドメインは、買った会社の画面で、ネームサーバーをCloudflareが示すものに変えます。
2. 先に絵チャNEOを準備します。`.env` に次のように書き、`pnpm start` で起動します。`TUNNEL` と `HOST` は、書かないか空にします。

   ```bash
   ADMIN_PASSWORD='12文字以上の推測できない合言葉'
   ADDRESS_HEADER=CF-Connecting-IP
   ```

3. [Cloudflareの管理画面](https://dash.cloudflare.com/?to=/:account/tunnels)で「Networking」→「Tunnels」→「Create Tunnel」を選び、名前（例: `oekaki-chat`）を付けて作ります。
4. PCのOSを選び、「Install and Run」に表示されたコマンドをPCで実行します。`cloudflared` を入れてあれば、次のコマンドだけで常駐します。Windowsでは、管理者として開いたコマンドプロンプトで、`sudo` を付けずに実行します。

   ```bash
   sudo cloudflared service install <トークン>
   ```

5. つながったら「Continue」を選びます。トンネルの一覧で「Healthy」と表示されていれば成功です。
6. トンネルを開き、「Routes」の「Add route」→「Published application」で、公開するURLを決めます。DNSの設定は自動で追加されます。

   | 項目 | 入れるもの |
   | --- | --- |
   | Hostname | サブドメイン（例: `chat`）を入れ、ドメインを選ぶ |
   | Service URL | `http://127.0.0.1:3000`（`PORT` を変えたときは、その番号） |

7. `https://chat.example.com/admin` を開いて部屋を作り、部屋のURLを共有します。[公開する前に確かめる](#公開する前に確かめる)ことも行ってください。

**トークンは合言葉と同じように扱ってください。** 知っている人は、誰でもこのトンネルを動かせます。漏れたときは、トンネルの「Overview」の「Rotate token」で「Also disconnect existing replicas」も選んで作り直し、下の「やめる」のコマンドの後に、新しいトークンで入れ直します。

`cloudflared` はPCの起動時に自動で動きますが、絵チャNEOは自動では起動しません。PCを再起動したら、`pnpm start` を実行してください。

#### 常駐したcloudflaredを操作する

Linuxのコマンドです。

| すること | コマンド |
| --- | --- |
| 状態を見る | `systemctl status cloudflared` |
| ログを見る | `sudo journalctl -u cloudflared -f` |
| 公開を一時的に止める | `sudo systemctl stop cloudflared` |
| 公開を再開する | `sudo systemctl start cloudflared` |
| 更新する（aptで入れたとき） | `sudo apt-get update && sudo apt-get install --only-upgrade cloudflared && sudo systemctl restart cloudflared` |
| やめる | `sudo cloudflared service uninstall` |

止めてもPCを再起動すると、また公開されます。公開をやめるときは「やめる」のコマンドを実行し、Cloudflareの管理画面でトンネルも削除します。macOSとWindowsでの更新は、[公式の手順](https://developers.cloudflare.com/tunnel/guides/update-cloudflared/)を見てください。

#### つながらないとき

| 症状 | 確かめること |
| --- | --- |
| `cloudflared が見つかりません` と出て起動しない | `cloudflared --version` が動くか。入れた直後なら、ターミナルを開き直す |
| Quick TunnelのURLが開けない | 表示された直後は使えないことがある。少し待って開き直す |
| `Error 1033` | `cloudflared` がつながっていない。常駐しているか、PCがスリープしていないかを確かめる |
| `502 Bad Gateway` | 絵チャNEOが動いていないか、「Service URL」が違う。PCで `http://127.0.0.1:3000/` が開けるか確かめる |
| ログに `Failed to dial a quic connection` | ファイアウォールが、外へ向かう7844番（UDPとTCP）を止めていないか |
| `cloudflared service is already installed` | 常駐できるのは1台に1つ。使っているトンネルに「Add route」で追加するか、`service uninstall` をしてから入れ直す |
| `An A, AAAA, or CNAME record with that host already exists` | 同じ名前のDNSの設定がある。別のサブドメインにするか、古い設定を消す |
| 追い出した人がすぐ入り直せる、20人ほどで満員になる | 固定のURLで `ADDRESS_HEADER=CF-Connecting-IP` を書き忘れていないか。忘れると、全員が運営者と同じIPとみなされる |

### 運営者の管理

`.env` に `ADMIN_PASSWORD` を書いて起動し、トップページの「管理画面」（`/admin`）を開いて合言葉を入れます。合言葉は、推測できない長いものにしてください。

- **部屋を作る:** 「部屋を作る」で作った部屋のURLを共有します。誰もいなくなっても24時間は残ります。
- **追い出す:** 管理画面から部屋に入り、「参加者の管理」を開きます。追い出した人のIPからは、24時間、どの部屋にも入れません。運営者と同じIPの人は、退室させるだけです。
- **絵と発言も消す:** 追い出す人の絵と発言、入退室と保存の知らせだけを消します。消せる絵は、部屋全体で直近400回までの操作です。レイヤーの追加・削除・名前と合成方法の変更は戻りません。
- **発言を消す:** 会話の「消す」を押します。
- **通報を見る:** 参加者が「通報」から送った文が、管理画面に出ます。サーバーの標準出力にも書きます。
- **部屋の削除と、入室禁止の解除:** 管理画面で行います。削除した部屋の絵と会話は、保存した記録からも消えます。

参加者の一覧と会話で名前の横に出る番号は、部屋の中で人ごとに違います。同じ名前を名乗る人を見分けられます。運営者の発言には「運営者」と出ます。

### 接続元のIP

サーバーは、接続数などを接続元のIPごとに制限します。`TUNNEL` を使うときは、自動で正しく区別します。自分で用意したリバースプロキシの後ろでは、`ADDRESS_HEADER` を指定してください。指定しないと、全員が1つのIPとみなされ、上限を分け合います。

- ヘッダーに値が複数あるときは、最後の値を使います。プロキシが、接続元のIPを最後に加えるか、置き換えるように設定してください。
- プロキシを通さずに接続できる状態で指定しないでください。接続元を偽れるようになります。

### 描く

ツールの使い方は、[ShiPainterNEOの使い方](https://github.com/sakots/shiPainterNEO/blob/main/docs/usage.md)と同じです。絵チャNEOでは次の所が違います。

- **レイヤー:** 並び・不透明度・表示・名前・合成方法は部屋で共有します。描く先のレイヤーは各自で選びます。「全消し」は全員の絵を消します。
- **戻る・進む:** 自分の操作だけが対象です。他の人が上から描いていても、自分の分だけが消えます。
- **入退室の知らせ:** 会話の欄に出ます。リロードなどで切れても、10秒以内に戻れば退室とみなしません。知らせは保存しないので、入り直すと消えます。
- **コピー:** 貼り付けた時点のコピー元が写ります。囲んだ後に他の人がそこを変えると、変えた後の絵になります。
- **表示の倍率:** 絵の全体が収まる倍率で始まります。
- **無い機能:** 投稿、動画、描きかけの自動保存、「窓」はありません。

### 上限

- 重い操作（太い水彩、広い範囲のぼかしや結合など）を続けると、一部が断られることがあります。計算量を1つのIPごとに制限しています。
- 部屋は50まで、1部屋は30人まで。絵か会話のある部屋は、全員が退室してから24時間で消えます。`ADMIN_PASSWORD` を指定しないとき、何も描かず発言もない部屋は、全員が退室するとすぐ消えます。
- `ADMIN_PASSWORD` を指定しないとき、1つのIPから続けて作れる部屋は5つまで。その後は10分に1つずつ作れます。
- レイヤーは1部屋7枚まで。
- 取り消せるのは1人89回まで。部屋全体で400回より前の操作は取り消せません。
- チャットは1回500文字まで。直近200件を保持します。

## 開発

```bash
pnpm dev        # 開発用に起動（変更を監視。画面はブラウザの再読み込みで反映）
pnpm typecheck  # 型チェック
pnpm test       # テスト
pnpm build      # 本番ビルド（dist/ に生成）
```

`pnpm dev` でも同じ設定を使えます。サーバーのコードを変えると自動で再起動し、部屋の内容は引き継ぎます。

`src/neo/` は、ShiPainterNEO（MITライセンス）から取り込んだ描画と画面の部品です。

仕様は `openspec/specs/`、変更の記録は `openspec/changes/` にあります。進め方の決まりは [AGENTS.md](AGENTS.md) を参照してください。

## 更新履歴

### [2027/01/03] v0.3.1

- メモリの消費を抑えるため、1部屋のレイヤーの上限を10枚から7枚に変更

### [2027/01/01] v0.3.0

- 接続数、入室の頻度、描画の計算量を、接続元のIPごとに制限する機能を追加
- 独自ドメインなしでインターネットに公開する設定 `TUNNEL` を追加
- 設定を `.env` に保存する機能を追加
- 運営者の合言葉を設定し、部屋の作成を運営者に限る機能を追加
- 運営者が参加者を追い出し、その人の絵と発言を消す機能を追加
- 運営者に通報する機能と、管理画面を追加
- トップページに、管理画面へのリンクを追加
- トップページに、今ある部屋の一覧を追加
- 部屋に名前を付ける機能を追加
- トップページの一覧に出さない部屋を作る機能を追加
- 今の絵を1枚のPNGに保存し、会話の欄で知らせる機能を追加
- 狭い画面で「通報」と、切断などの知らせが見えない問題を修正
- 高さの足りない画面で、ツールバーの下のボタンを押せない問題を修正
- 部屋にいる参加者の一覧を追加
- 会話の欄に、入室と退室の知らせを出す機能を追加
- 発言に、同じ名前の人を見分ける番号を追加
- 誰もいない部屋を、24時間で消す機能を追加
- 使うメモリの上限を追加
- サーバーを再起動しても、部屋の絵と会話の続きから始める機能を追加
- キャンバスを1280×800から1920×1200に拡大
- Windowsで、コマンドを打たずにサーバーを起動・設定・停止できる管理ウィンドウ `start-windows.cmd` を追加
- 重い描画の計算で、サーバー全体の応答が止まる問題を修正
- マスクやテクスチャを使う水彩・薄消し・エアブラシが遅い問題を修正

### [2026/12/31] v0.2.0

- [ShiPainterNEO](https://github.com/sakots/shiPainterNEO)と同じ描画ツール・描画方法・マスク・テクスチャ・保管ペンで、複数人が同時に描ける機能を追加
- 部屋で共有するレイヤーを追加
- キャンバスを拡大・縮小する機能を追加
- 自分の操作を取り消す「戻る」と、やり直す「進む」を追加
- 1部屋に描ける量の上限を廃止

### [2026/12/31] v0.1.0

- 部屋ごとのURLを作り、複数人で同じ絵を同時に描く機能を追加
- 途中入室・リロード・再接続のときに、現在の絵を復元する機能を追加
- 部屋の中でのチャット機能を追加
