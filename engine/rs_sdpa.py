"""Fast attention that fits in memory on ROCm for Windows (Radeon Scripter patch).

CUDA has kernels that never build the full score matrix. Here PyTorch falls back to a
plain path that builds it in fp32: 40 GB for a 4K depth map, and slow well before that.
This is the same formula in the tensors' own type, a slice of the queries at a time.
"""

import torch
import torch.nn.functional as F

BUDGET = 256 * 2**20  # bytes of scores per slice


def install():
    plain = F.scaled_dot_product_attention
    if not getattr(torch.version, "hip", None) or hasattr(plain, "rsPlain"):
        return

    def attention(query, key, value, attn_mask=None, dropout_p=0.0, is_causal=False, **rest):
        if (
            attn_mask is not None
            or is_causal
            or dropout_p
            or rest
            or query.device.type != "cuda"
            or torch.is_grad_enabled()
        ):
            return plain(query, key, value, attn_mask=attn_mask, dropout_p=dropout_p, is_causal=is_causal, **rest)
        row = key.shape[-2] * query.element_size()
        for size in query.shape[:-2]:
            row *= size
        rows = max(1, BUDGET // max(1, row))
        scale = query.shape[-1] ** -0.5
        turned = key.transpose(-2, -1)
        parts = [((part * scale) @ turned).softmax(-1) @ value for part in query.split(rows, dim=-2)]
        return parts[0] if len(parts) == 1 else torch.cat(parts, dim=-2)

    attention.rsPlain = plain
    F.scaled_dot_product_attention = attention
