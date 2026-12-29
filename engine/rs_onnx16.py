"""Fast fp16 ONNX export (Radeon Scripter patch).

torch.onnx.export runs the model once on the CPU. Consumer CPUs have no fp16
convolutions, so tracing RIFE in fp16 at 1080p takes minutes, again for every new
frame size. Here the model is traced in fp32, which takes seconds, and the graph is
turned into the fp16 one afterwards.
"""

import os


def exportHalf(torch, model, inputs, path, **options):
    import onnx

    traced = f"{path}.{os.getpid()}.tmp"
    dtype = getattr(model, "dtype", None)
    try:
        model.float()
        if dtype is not None:
            model.dtype = torch.float32
        torch.onnx.export(model, tuple(x.float() for x in inputs), traced, **options)
        graph = onnx.load(traced)
        toHalf(graph)
        onnx.save(graph, traced)
        os.replace(traced, path)
    finally:
        model.half()
        if dtype is not None:
            model.dtype = dtype
        if os.path.exists(traced):
            os.remove(traced)


def toHalf(model):
    import numpy as np
    from onnx import AttributeProto, TensorProto, numpy_helper

    single, half = TensorProto.FLOAT, TensorProto.FLOAT16
    graph = model.graph
    if any(a.type in (AttributeProto.GRAPH, AttributeProto.GRAPHS) for n in graph.node for a in n.attribute):
        raise ValueError("Subgraphs are not supported.")

    # Resize takes roi and scales in fp32 whatever the image type is.
    makers = {name: node for node in graph.node for name in node.output}
    keep, queue = set(), []
    for node in graph.node:
        if node.op_type == "Resize":
            queue += [name for name in node.input[1:3] if name]
    while queue:
        name = queue.pop()
        if name in keep:
            continue
        keep.add(name)
        if name in makers:
            queue += [i for i in makers[name].input if i]

    def convert(tensor):
        if tensor.data_type == single:
            name, limit = tensor.name, np.finfo(np.float16).max
            values = np.clip(numpy_helper.to_array(tensor), -limit, limit).astype(np.float16)
            tensor.CopyFrom(numpy_helper.from_array(values, name))

    for tensor in graph.initializer:
        if tensor.name not in keep:
            convert(tensor)
    for node in graph.node:
        if any(name in keep for name in node.output):
            continue
        for attribute in node.attribute:
            if attribute.type == AttributeProto.TENSOR:
                convert(attribute.t)
            elif node.op_type == "Cast" and attribute.name == "to" and attribute.i == single:
                attribute.i = half
    for value in [*graph.input, *graph.output, *graph.value_info]:
        if value.name not in keep and value.type.tensor_type.elem_type == single:
            value.type.tensor_type.elem_type = half
