# Wenjin Mincho 2.100 stroke plans

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README.md) · **English**

This directory holds editable plans for **11,062 characters and 133,685 strokes**, one file per [lowercase hexadecimal code point](https://github.com/1yx/makemeasongti/tree/engine/data/wenjin-2.100/plans). Compare [the plan for 蛯](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/plans/86ef.json) with [its published drawing](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json). Each stroke records boundary information and an ordered centerline. See the [plan format](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md#editable-stroke-plans) and [data license](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE-en.md).

## Provenance and integrity

The source is [graphics.txt](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) on the main branch. Its SHA-256 is `48fcfb9350e3baa5f8a2d53a937b17b62254cd5a3383aac58d03b81f41144507`, recorded as `source` in [origin.json](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json). [Transcription](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py) translates stroke paths into original-outline anchors and cut coordinates, preserving stroke order and the direction of each median.

Concatenate the binary SHA-256 digests of the plan files in input order, then hash that byte string with SHA-256. The result, `6427a521fd1536a4616785523b86fcffc75345f5e6e4ee820730b21ccdc80873`, is the `plans` field in the assembly summary. The local inputs used for this edition have the following digests. See [sources](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md#sources-for-the-wenjin-edition) for their roles.

| Input | SHA-256 |
| --- | --- |
|gsc_db.csv|`9948845f17a7865c0f43efa5bbf9d1fa60ecdce02391083cae1e430e5aad9fde`|
|WenJinMinchoP0-Regular.ttf|`2128e910bb0b335011470f38309678ca83a5f8116a09629d3b37c21b71de7f76`|
|WenJinMinchoP2-Regular.ttf|`62d6cde53928e610c1d836646885b5a20937847c2f0df35de4a8de234fe700bf`|
|WenJinMinchoP3-Regular.ttf|`1a782d99ba924eb5b80a0dabd57d6f49dd04abcbcf61459e23bac28aef39a270`|

## Assembly and maintenance

Run this from the branch root with matching `local/library/input.json` and `local/library/font-inputs/`. Each plan checks the original path against `ink`. Transcribe again if the outline or its coordinate text changes.

```sh
uv run --no-sync songti assemble local/library data/wenjin-2.100 build/rebuilt
```

General inference and independent verification do not read the plans. Verification examines the saved drawings after assembly. Follow the [full run guide](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md) to transcribe and assemble in a new directory and repeat the independent checks. Commit changed plans, provenance and updated digests. Leave local inputs and progress files out.

## Attribution

Editable character stroke plans by [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti). Original contributions licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

**Markdown**

```markdown
Editable character stroke plans by [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti). Original contributions licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
```

**HTML**

```html
Editable character stroke plans by
<a href="https://chinese-typing-practice.com/projects/makemeasongti">Make Me a Songti</a>.
Original contributions licensed under
<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
```

Retain applicable copyright and source notices. Identify any changes and keep existing modification records. Adjust the credit to suit the medium.
