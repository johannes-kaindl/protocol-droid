// GENERIERT von scripts/build-assets.mjs — nicht von Hand editieren. Größe/SHA-256 der Release-Assets.
// Bewusst OHNE Version: die Version des Asset-Releases steht in engine-manifest.ts (ASSET_RELEASE).
import type { ModelFile } from "./engine-manifest";

export const ASSET_SETS: Record<string, ModelFile[]> = {
  "runtime": [
    {
      "key": "worker",
      "fileName": "pd-worker.js",
      "bytes": 569966,
      "sha256": "db3408e594473d3dee76b35cd9526fdfa1843315233cfb28b3c318e180431dbd",
      "license": "AGPL-3.0-or-later (enthält @huggingface/transformers Apache-2.0, onnxruntime-web MIT)"
    },
    {
      "key": "wasm",
      "fileName": "ort-wasm-simd-threaded.asyncify.wasm",
      "bytes": 26861777,
      "sha256": "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082",
      "license": "MIT (onnxruntime-web)"
    }
  ],
  "diarization": [
    {
      "key": "pyannote-segmentation-3.0--config.json",
      "fileName": "pyannote-segmentation-3.0--config.json",
      "bytes": 408,
      "sha256": "5a4c6bb4f49f1b47c9bd398aac78b8cd4a9f30a0ff91b5c2dc68d05e13e160cf",
      "license": "MIT (pyannote-segmentation-3.0)",
      "modelId": "onnx-community/pyannote-segmentation-3.0",
      "path": "config.json"
    },
    {
      "key": "pyannote-segmentation-3.0--preprocessor_config.json",
      "fileName": "pyannote-segmentation-3.0--preprocessor_config.json",
      "bytes": 158,
      "sha256": "dfc7d35a3895f8997eb94521e28b1921c03480a34fa9bcbb6bef1f1934f81480",
      "license": "MIT (pyannote-segmentation-3.0)",
      "modelId": "onnx-community/pyannote-segmentation-3.0",
      "path": "preprocessor_config.json"
    },
    {
      "key": "pyannote-segmentation-3.0--onnx--model.onnx",
      "fileName": "pyannote-segmentation-3.0--onnx--model.onnx",
      "bytes": 5986908,
      "sha256": "057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25",
      "license": "MIT (pyannote-segmentation-3.0)",
      "modelId": "onnx-community/pyannote-segmentation-3.0",
      "path": "onnx/model.onnx"
    },
    {
      "key": "wespeaker-voxceleb-resnet34-LM--config.json",
      "fileName": "wespeaker-voxceleb-resnet34-LM--config.json",
      "bytes": 38,
      "sha256": "4a65a1544d2085d7819632f130583d83f6815f49ef6c8ba6c8eb460bd4085041",
      "license": "CC-BY-4.0 (WeSpeaker ResNet34-LM, Namensnennung im README)",
      "modelId": "onnx-community/wespeaker-voxceleb-resnet34-LM",
      "path": "config.json"
    },
    {
      "key": "wespeaker-voxceleb-resnet34-LM--preprocessor_config.json",
      "fileName": "wespeaker-voxceleb-resnet34-LM--preprocessor_config.json",
      "bytes": 371,
      "sha256": "a81bbded0530b1bf5c3d395d2c5c7c266686e348be5989171290ace960f24ec2",
      "license": "CC-BY-4.0 (WeSpeaker ResNet34-LM, Namensnennung im README)",
      "modelId": "onnx-community/wespeaker-voxceleb-resnet34-LM",
      "path": "preprocessor_config.json"
    },
    {
      "key": "wespeaker-voxceleb-resnet34-LM--onnx--model.onnx",
      "fileName": "wespeaker-voxceleb-resnet34-LM--onnx--model.onnx",
      "bytes": 26535549,
      "sha256": "3955447b0499dc9e0a4541a895df08b03c69098eba4e56c02b5603e9f7f4fcbb",
      "license": "CC-BY-4.0 (WeSpeaker ResNet34-LM, Namensnennung im README)",
      "modelId": "onnx-community/wespeaker-voxceleb-resnet34-LM",
      "path": "onnx/model.onnx"
    }
  ],
  "vad": [
    {
      "key": "silero-vad--onnx--model.onnx",
      "fileName": "silero-vad--onnx--model.onnx",
      "bytes": 2243022,
      "sha256": "a4a068cd6cf1ea8355b84327595838ca748ec29a25bc91fc82e6c299ccdc5808",
      "license": "MIT (Silero VAD v5, ONNX-Konvertierung onnx-community)",
      "modelId": "onnx-community/silero-vad",
      "path": "onnx/model.onnx"
    }
  ],
  "asr-base": [
    {
      "key": "whisper-base--config.json",
      "fileName": "whisper-base--config.json",
      "bytes": 2243,
      "sha256": "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-base",
      "path": "config.json"
    },
    {
      "key": "whisper-base--generation_config.json",
      "fileName": "whisper-base--generation_config.json",
      "bytes": 3832,
      "sha256": "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-base",
      "path": "generation_config.json"
    },
    {
      "key": "whisper-base--preprocessor_config.json",
      "fileName": "whisper-base--preprocessor_config.json",
      "bytes": 339,
      "sha256": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-base",
      "path": "preprocessor_config.json"
    },
    {
      "key": "whisper-base--tokenizer.json",
      "fileName": "whisper-base--tokenizer.json",
      "bytes": 2480466,
      "sha256": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-base",
      "path": "tokenizer.json"
    },
    {
      "key": "whisper-base--tokenizer_config.json",
      "fileName": "whisper-base--tokenizer_config.json",
      "bytes": 282682,
      "sha256": "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-base",
      "path": "tokenizer_config.json"
    },
    {
      "key": "whisper-base--onnx--encoder_model_quantized.onnx",
      "fileName": "whisper-base--onnx--encoder_model_quantized.onnx",
      "bytes": 23201314,
      "sha256": "5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-base",
      "path": "onnx/encoder_model_quantized.onnx"
    },
    {
      "key": "whisper-base--onnx--decoder_model_merged_quantized.onnx",
      "fileName": "whisper-base--onnx--decoder_model_merged_quantized.onnx",
      "bytes": 53693315,
      "sha256": "fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-base",
      "path": "onnx/decoder_model_merged_quantized.onnx"
    }
  ],
  "asr-small": [
    {
      "key": "whisper-small--config.json",
      "fileName": "whisper-small--config.json",
      "bytes": 2227,
      "sha256": "457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "config.json"
    },
    {
      "key": "whisper-small--generation_config.json",
      "fileName": "whisper-small--generation_config.json",
      "bytes": 3893,
      "sha256": "f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "generation_config.json"
    },
    {
      "key": "whisper-small--preprocessor_config.json",
      "fileName": "whisper-small--preprocessor_config.json",
      "bytes": 339,
      "sha256": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "preprocessor_config.json"
    },
    {
      "key": "whisper-small--tokenizer.json",
      "fileName": "whisper-small--tokenizer.json",
      "bytes": 2480466,
      "sha256": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "tokenizer.json"
    },
    {
      "key": "whisper-small--tokenizer_config.json",
      "fileName": "whisper-small--tokenizer_config.json",
      "bytes": 282683,
      "sha256": "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "tokenizer_config.json"
    },
    {
      "key": "whisper-small--onnx--encoder_model_quantized.onnx",
      "fileName": "whisper-small--onnx--encoder_model_quantized.onnx",
      "bytes": 92326160,
      "sha256": "a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "onnx/encoder_model_quantized.onnx"
    },
    {
      "key": "whisper-small--onnx--decoder_model_merged_quantized.onnx",
      "fileName": "whisper-small--onnx--decoder_model_merged_quantized.onnx",
      "bytes": 156750845,
      "sha256": "ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "onnx/decoder_model_merged_quantized.onnx"
    }
  ],
  "asr-small-webgpu": [
    {
      "key": "whisper-small--config.json",
      "fileName": "whisper-small--config.json",
      "bytes": 2227,
      "sha256": "457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "config.json"
    },
    {
      "key": "whisper-small--generation_config.json",
      "fileName": "whisper-small--generation_config.json",
      "bytes": 3893,
      "sha256": "f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "generation_config.json"
    },
    {
      "key": "whisper-small--preprocessor_config.json",
      "fileName": "whisper-small--preprocessor_config.json",
      "bytes": 339,
      "sha256": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "preprocessor_config.json"
    },
    {
      "key": "whisper-small--tokenizer.json",
      "fileName": "whisper-small--tokenizer.json",
      "bytes": 2480466,
      "sha256": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "tokenizer.json"
    },
    {
      "key": "whisper-small--tokenizer_config.json",
      "fileName": "whisper-small--tokenizer_config.json",
      "bytes": 282683,
      "sha256": "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "tokenizer_config.json"
    },
    {
      "key": "whisper-small--onnx--encoder_model.onnx",
      "fileName": "whisper-small--onnx--encoder_model.onnx",
      "bytes": 352825870,
      "sha256": "b37cd6625dc36f9178ec7539a1876b9680ea26a910097e092be39dc766320c7b",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "onnx/encoder_model.onnx"
    },
    {
      "key": "whisper-small--onnx--decoder_model_merged_q4.onnx",
      "fileName": "whisper-small--onnx--decoder_model_merged_q4.onnx",
      "bytes": 233149327,
      "sha256": "795c61b344576719c2b249cc9911c78b4cc552c8c6a5407be21a3380a0791b13",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-small",
      "path": "onnx/decoder_model_merged_q4.onnx"
    }
  ],
  "asr-large-v3-turbo": [
    {
      "key": "whisper-large-v3-turbo--config.json",
      "fileName": "whisper-large-v3-turbo--config.json",
      "bytes": 1332,
      "sha256": "35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-large-v3-turbo",
      "path": "config.json"
    },
    {
      "key": "whisper-large-v3-turbo--generation_config.json",
      "fileName": "whisper-large-v3-turbo--generation_config.json",
      "bytes": 3897,
      "sha256": "16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-large-v3-turbo",
      "path": "generation_config.json"
    },
    {
      "key": "whisper-large-v3-turbo--preprocessor_config.json",
      "fileName": "whisper-large-v3-turbo--preprocessor_config.json",
      "bytes": 340,
      "sha256": "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-large-v3-turbo",
      "path": "preprocessor_config.json"
    },
    {
      "key": "whisper-large-v3-turbo--tokenizer.json",
      "fileName": "whisper-large-v3-turbo--tokenizer.json",
      "bytes": 2480617,
      "sha256": "6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-large-v3-turbo",
      "path": "tokenizer.json"
    },
    {
      "key": "whisper-large-v3-turbo--tokenizer_config.json",
      "fileName": "whisper-large-v3-turbo--tokenizer_config.json",
      "bytes": 282843,
      "sha256": "844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-large-v3-turbo",
      "path": "tokenizer_config.json"
    },
    {
      "key": "whisper-large-v3-turbo--onnx--encoder_model_q4f16.onnx",
      "fileName": "whisper-large-v3-turbo--onnx--encoder_model_q4f16.onnx",
      "bytes": 369974078,
      "sha256": "aafd3383f1aa372db0825a885730ebbbae7e34871ec0460428663c69641a63d0",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-large-v3-turbo",
      "path": "onnx/encoder_model_q4f16.onnx"
    },
    {
      "key": "whisper-large-v3-turbo--onnx--decoder_model_merged_q4f16.onnx",
      "fileName": "whisper-large-v3-turbo--onnx--decoder_model_merged_q4f16.onnx",
      "bytes": 193505017,
      "sha256": "45981cdd958a4c8e1447839850d2e6e27e30974ccbe31b4a1e5ebe9ad8965a5f",
      "license": "MIT (OpenAI Whisper), ONNX-Konvertierung onnx-community",
      "modelId": "onnx-community/whisper-large-v3-turbo",
      "path": "onnx/decoder_model_merged_q4f16.onnx"
    }
  ]
};
