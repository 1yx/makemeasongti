# Wenjin Mincho 2.100 stroke plans

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README.md) · **English**

This directory holds editable plans for **11,062 characters and 133,685 strokes**, one file per [lowercase hexadecimal code point](https://github.com/1yx/makemeasongti/tree/engine/data/wenjin-2.100/plans). Compare [the plan for 蛯](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/plans/86ef.json) with [its published drawing](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json). Each stroke records boundary information and an ordered centerline. See the [plan format](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md#editable-stroke-plans) and [data license](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE-en.md).

## Provenance and integrity

The point source is [graphics.txt](https://github.com/1yx/makemeasongti/blob/v1.0.3/volume/graphics.txt) from v1.0.3. Its SHA-256 is `e36b2bf888feb18539c5f7d9e6903cf993677ced2923addfb16d7ae93ac23274`, recorded as `source` in [origin.json](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json). [Transcription](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py) translates stroke paths into original-outline anchors and cut coordinates, preserving stroke order and the direction of each median.

Version 2.0.1 uses the same plans. Assembly restores the point drawings, then `songti centerline` converts each ordered set of points into one open SVG path. See the [verification report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md) for both file digests.

Concatenate the binary SHA-256 digests of the plan files in input order, then hash that byte string with SHA-256. The result, `10bccd5dfa49daeb0d6d3e00982221d8ed0ca36cc65608461dd5b83de59d6bc1`, is the `plans` field in the assembly summary. The [manifest](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/sources.json) pins the two public inputs by commit, size and SHA-256. The regular P0 font includes all 11,062 characters, including 196 outside the Basic Multilingual Plane. See [how to reproduce the drawings](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md#rebuild-from-public-sources). See [sources](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md#sources-for-the-wenjin-edition) for their roles.

| Input | SHA-256 |
| --- | --- |
|[gsc_db.csv](https://raw.githubusercontent.com/marpalo/gsc_db.csv/0fffe21c0c3271ca3e711b02867c0e373d94d9c9/gsc_db.csv)|`9948845f17a7865c0f43efa5bbf9d1fa60ecdce02391083cae1e430e5aad9fde`|
|[WenJinMinchoP0-Regular.ttf](https://raw.githubusercontent.com/takushun-wu/WenJinMincho/8895bdbe76e3a5aa2881a479434c447868bc8144/ttf/WenJinMinchoP0-Regular.ttf)|`2128e910bb0b335011470f38309678ca83a5f8116a09629d3b37c21b71de7f76`|

## Maintaining the plans

The `ink` digest binds each plan to the original outline. If the outline or its coordinate text changes, transcribe the plan again. General inference and independent verification never read the plans. Verify saved drawings after assembly and update the changed plans, provenance and digests together.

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
