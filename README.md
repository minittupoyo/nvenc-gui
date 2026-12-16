# NVEnc GUI

[NVEncC](https://github.com/rigaya/NVEnc) のGUIフロントエンド (Wails v3 + React)。操作はHandBrakeを参考にしています。

NVEncC本体は同梱していません。初回起動時の設定画面からGitHubの公式リリースをダウンロードするか、既存の `NVEncC64.exe` を指定してください。

## 開発

```
wails3 dev      # 開発モード
wails3 build    # bin/nvenc-gui.exe を生成
```

テスト (NVEncCとサンプル動画が必要なものは環境変数で有効化):

```
NVENC_EXE=<NVEncC64.exe> NVENC_SAMPLE=<動画> go test ./...
```

ffmpeg/ffprobe (PATH上、NVEncCと同じフォルダ、またはアプリ設定からのダウンロード) があれば、再生時間や言語などの詳細なソース情報と、範囲エディタのプレビューを使えます。
