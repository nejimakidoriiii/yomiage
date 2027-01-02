# yomiage

日本語の文章を合成し、Linuxの既定の音声出力デバイスから読み上げるコマンドです。再生が完了すると終了します。音声ファイルは保存しません。

## 必要な環境

- Node.js 22以上とnpm
- ALSAの `aplay`（Ubuntu/Debianでは `alsa-utils` パッケージ）と、再生可能な既定の音声出力デバイス
- Hugging Faceへのネットワーク接続（初回とモデル・辞書の再取得時のみ）

## インストール

このリポジトリのルートで実行します。

```sh
npm ci
npm link
```

`npm link` はnpmのグローバル実行ファイル用ディレクトリに `yomiage` を登録します。そのディレクトリを `PATH` に含めてください。

## モデルの準備

標準モデルを使うときは音声合成用の `chibi-tts` を取得します。標準モデルとローカルモデルのどちらでも、日本語の読みを推定する `chibi-yomi` と辞書 `words.tsv` を使用します。取得元はHugging Face、保存先は `~/.cache/yomiage/models/` です。`XDG_CACHE_HOME` に絶対パスを指定している場合は、その下の `yomiage/models/` に保存します。

次回からは保存したファイルを使い、オフラインで読み上げられます。実行時に各ファイルのサイズとSHA-256をchibi-runtimeのカタログと照合し、不足しているファイルや一致しないファイルだけを再取得します。読み上げる文章はローカルで処理します。

### 追加学習済みのローカルモデル

[chibi-tts](https://github.com/simulacra-inc/chibi-tts) の `add-voice` で追加学習したモデルを使用できます。chibi-tts側の手順に従ってベースモデル、読み推定モデルと辞書、使用許諾のある話者の録音を用意し、chibi-ttsの作業ディレクトリで実行します。

```sh
uv run chibi-tts add-voice --voice myvoice --reference myvoice.wav --base base/ \
    --work work/myvoice --yomi chibi-yomi-base --yomi-words words.tsv
```

生成される `work/myvoice/model/` が変換元のチェックポイントです。[chibi-runtime](https://github.com/simulacra-inc/chibi-runtime) の使用バージョン（0.8.0）に対応するソースの `reference/tts/` で次を実行します。`CHECKPOINT` は変換元、`MODEL` は出力先の絶対パスに置き換えてください。

```sh
CHECKPOINT=/path/to/chibi-tts/work/myvoice/model
MODEL=/path/to/custom.gguf
uv run python convert.py "$CHECKPOINT" "$MODEL" --weights q4
```

追加学習済みモデルの変換では `--pinned` を使用しません。GGUFはこのリポジトリに含めず、手元のファイルを指定します。アップロードは不要です。

## オプション

| オプション | 動作 |
|---|---|
| `--model FILE` | 対応するローカルGGUFを使用します。省略時は標準モデルを使用します。 |
| `--voice NAME` / `--voice=NAME` | 選択したモデルに登録されている声を名前で指定します。声名がオプション名と同じ場合は `--voice=--voice` のように `=` で指定します。省略時はそのモデルの既定の声を使用します。 |
| `--list-voices` | 選択したモデルの声の名前を標準出力に表示します。文章入力を待たず、合成・再生もしません。 |

読み込めないモデルや未登録の声を指定した場合は、理由を標準エラーに表示し、別のモデルや声で代替再生せず非ゼロ終了します。オプション名を文章として渡すときは、その前に `--` を置いてください。声名に制御文字が含まれる場合、一覧ではエスケープ表記になります。

## 使用例

```sh
yomiage "こんにちは、今日はいい天気です。" </dev/null
```

```sh
printf '%s\n' '明日は雨が降るでしょう。' | yomiage
```

```sh
printf '%s\n' '日本語の読み上げを確認します。' > input.txt
yomiage < input.txt
```

```sh
yomiage --list-voices </dev/null
yomiage --voice mio "こんにちは。" </dev/null
yomiage --model "$MODEL" --list-voices </dev/null
printf '%s\n' '今日は晴れです。' | yomiage --model "$MODEL" --voice myvoice
```

文章引数を指定した場合は標準入力を読みません。文章引数がない場合は標準入力をEOFまで読みます。入力、合成、再生に失敗した場合は非ゼロで終了します。読み上げ内容は周囲の人にも聞こえるため、個人情報などを含む文章を扱う場合は出力先と周囲を確認してください。
