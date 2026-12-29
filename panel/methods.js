// Generated from the engine's --list_methods: what runs on an AMD GPU.
var RS_METHODS = {
  "interpolate": {
    "rocm": [
      "distildrba-rocm",
      "distildrba-lite-rocm",
      "rife-rocm",
      "rife4.6-rocm",
      "rife4.15-lite-rocm",
      "rife4.16-lite-rocm",
      "rife4.17-rocm",
      "rife4.18-rocm",
      "rife4.20-rocm",
      "rife4.21-rocm",
      "rife4.22-rocm",
      "rife4.22-lite-rocm",
      "rife4.25-rocm",
      "rife4.25-lite-rocm",
      "rife4.25-heavy-rocm",
      "rife4.26-ultra-rocm",
      "rife_elexor-rocm"
    ],
    "directml": [
      "rife4.6-directml",
      "rife4.15-directml",
      "rife4.17-directml",
      "rife4.18-directml",
      "rife4.20-directml",
      "rife4.21-directml",
      "rife4.22-directml",
      "rife4.22-lite-directml",
      "rife4.25-directml",
      "rife4.25-lite-directml",
      "rife4.25-heavy-directml",
      "rife4.26-directml",
      "rife4.26-heavy-directml",
      "rife4.26-ultra-directml"
    ],
    "ncnn": [
      "rife-ncnn",
      "rife4.6-ncnn",
      "rife4.15-lite-ncnn",
      "rife4.16-lite-ncnn",
      "rife4.17-ncnn",
      "rife4.18-ncnn",
      "rife4.20-ncnn",
      "rife4.21-ncnn",
      "rife4.22-ncnn",
      "rife4.22-lite-ncnn"
    ],
    "cpu": []
  },
  "upscale": {
    "rocm": [
      "shufflecugan-rocm",
      "cyte-rocm",
      "span-rocm",
      "open-proteus-rocm",
      "aniscale2-rocm",
      "rtmosr-rocm",
      "saryn-rocm",
      "fallin_soft-rocm",
      "fallin_strong-rocm",
      "gauss-rocm",
      "figsr-rocm",
      "smosr-rocm",
      "smovsr-rocm",
      "animesr-rocm"
    ],
    "directml": [
      "adore-directml",
      "fallin_soft-directml",
      "fallin_strong-directml",
      "cyte-directml",
      "span-directml",
      "shufflecugan-directml",
      "open-proteus-directml",
      "aniscale2-directml",
      "rtmosr-directml",
      "saryn-directml",
      "animesr-directml",
      "gauss-directml",
      "smosr-directml",
      "smovsr-directml",
      "artcnn_c4f16-directml",
      "artcnn_c4f16_dn-directml",
      "artcnn_c4f16_ds-directml",
      "artcnn_c4f32-directml",
      "artcnn_c4f32_dn-directml",
      "artcnn_c4f32_ds-directml",
      "artcnn_r8f64-directml",
      "artcnn_r16f96-directml"
    ],
    "ncnn": [
      "shufflecugan-ncnn",
      "span-ncnn"
    ],
    "cpu": []
  },
  "dedup": {
    "rocm": [
      "ssim-rocm",
      "mse-rocm",
      "flownets-rocm",
      "vmaf-rocm"
    ],
    "directml": [],
    "ncnn": [],
    "cpu": [
      "block",
      "dedupnet",
      "ssim",
      "mse",
      "vmaf"
    ]
  },
  "stabilize": {
    "rocm": [
      "dut-rocm"
    ],
    "directml": [],
    "ncnn": [],
    "cpu": [
      "classic"
    ]
  },
  "restore": {
    "rocm": [
      "scunet-rocm",
      "nafnet-rocm",
      "dpir-rocm",
      "real-plksr-rocm",
      "anime1080fixer-rocm",
      "fastlinedarken-rocm",
      "gater3-rocm",
      "deepdeband-f-rocm",
      "deh264_real-rocm",
      "deh264_span-rocm",
      "hurrdeblur-rocm",
      "dehalo-rocm",
      "linethinner-lite-rocm",
      "linethinner-medium-rocm",
      "linethinner-heavy-rocm",
      "temporalfix-rocm"
    ],
    "directml": [
      "scunet-directml",
      "anime1080fixer-directml",
      "gater3-directml",
      "deh264_real-directml",
      "deh264_span-directml",
      "hurrdeblur-directml",
      "dehalo-directml"
    ],
    "ncnn": [],
    "cpu": [
      "autocas",
      "linethinner-lite",
      "linethinner-medium",
      "linethinner-heavy"
    ]
  },
  "moblur": {
    "rocm": [
      "rife4.6-rocm",
      "rife4.25-rocm"
    ],
    "directml": [
      "rife4.6-directml",
      "rife4.25-directml"
    ],
    "ncnn": [],
    "cpu": []
  },
  "segment": {
    "rocm": [
      "anime-rocm",
      "birefnet-rocm"
    ],
    "directml": [
      "anime-directml"
    ],
    "ncnn": [],
    "cpu": []
  },
  "autoclip": {
    "rocm": [
      "transnetv2-rocm",
      "omnishotcut-rocm"
    ],
    "directml": [
      "maxxvit-directml"
    ],
    "ncnn": [],
    "cpu": [
      "pyscenedetect"
    ]
  },
  "scenechange": {
    "rocm": [
      "ssim-rocm",
      "mse-rocm",
      "transnetv2-rocm",
      "omnishotcut-rocm"
    ],
    "directml": [
      "maxxvit-directml"
    ],
    "ncnn": [],
    "cpu": [
      "ssim",
      "mse"
    ]
  },
  "depth": {
    "rocm": [
      "small_v2-rocm",
      "video_small_v2-rocm",
      "video_small_v3-rocm",
      "video_base_v3-rocm",
      "video_limbo-rocm",
      "video_limbo_v2-rocm",
      "video_limbo_v3-rocm",
      "small_v3-rocm",
      "base_v3-rocm",
      "large_v3-rocm",
      "limbo-rocm",
      "limbo_v2-rocm",
      "limbo_v3-rocm",
      "moge3-rocm"
    ],
    "directml": [
      "small_v2-directml",
      "moge3-directml"
    ],
    "ncnn": [],
    "cpu": []
  },
  "obj_detect": {
    "rocm": [],
    "directml": [
      "yolov9_small-directml",
      "yolov9_medium-directml",
      "yolov9_large-directml"
    ],
    "ncnn": [],
    "cpu": []
  }
};
if (typeof module !== 'undefined') module.exports = RS_METHODS;
