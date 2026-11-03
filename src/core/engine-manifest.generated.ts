// GENERIERT von scripts/build-assets.mjs — nicht von Hand editieren. Größe/SHA-256 der Release-Assets.
// Bewusst OHNE Version: die Version des Asset-Releases steht in engine-manifest.ts (ASSET_RELEASE).
import type { ModelFile } from "./engine-manifest";

export const ASSET_SETS: Record<string, ModelFile[]> = {
  "runtime": [
    {
      "key": "worker",
      "fileName": "pd-worker.js",
      "bytes": 558446,
      "sha256": "5d7d8980437ac81796f7c1f7cdb17f0d08986b2b37427abf725f126910c73fd1",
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
  ]
};
