/*
 * Copyright (c) 2015 Sylvain Peyrefitte
 *
 * This file is part of mstsc.js.
 *
 * mstsc.js is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */

/**
 * decompress bitmap from RLE algorithm
 * @param	bitmap	{object} bitmap object of bitmap event of node-rdpjs
 */
// import('./rle')
function decompress (bitmap) {
	var fName = null;
	switch (bitmap.bitsPerPixel) {
		case 15:
			fName = 'bitmap_decompress_15';
			break;
		case 16:
			fName = 'bitmap_decompress_16';
			break;
		case 24:
			fName = 'bitmap_decompress_24';
			break;
		case 32:
			fName = 'bitmap_decompress_32';
			break;
		default:
			throw 'invalid bitmap data format';
	}

	var input = new Uint8Array(bitmap.data);
	var inputPtr = Module._malloc(input.length);
	var inputHeap = new Uint8Array(Module.HEAPU8.buffer, inputPtr, input.length);
	inputHeap.set(input);

	var output_width = bitmap.destRight - bitmap.destLeft + 1;
	var output_height = bitmap.destBottom - bitmap.destTop + 1;
	var ouputSize = output_width * output_height * 4;
	var outputPtr = Module._malloc(ouputSize);

	var outputHeap = new Uint8Array(Module.HEAPU8.buffer, outputPtr, ouputSize);

	var res = Module.ccall(fName,
		'number',
		['number', 'number', 'number', 'number', 'number', 'number', 'number', 'number'],
		[outputHeap.byteOffset, output_width, output_height, bitmap.width, bitmap.height, inputHeap.byteOffset, input.length]
	);

	var output = new Uint8ClampedArray(outputHeap.buffer, outputHeap.byteOffset, ouputSize);
	// 拷贝一份脱离 wasm 堆，free 之后队列里的数据仍然有效
	var data = new Uint8ClampedArray(output);

	Module._free(inputPtr);
	Module._free(outputPtr);

	return { width : output_width, height : output_height, data : data };
}

/**
 * Un compress bitmap are reverse in y axis
 */
function reverse (bitmap) {
	return { width : bitmap.width, height : bitmap.height, data : new Uint8ClampedArray(bitmap.data) };
}
export class Canvas {
	constructor(canvas) {
		this.canvas = canvas;
		this.ctx = canvas.getContext("2d");
		// 待绘制位图队列，攒到下一帧统一提交，避免高频 putImageData 拖慢主线程
		this.pending = [];
		this.scheduled = false;
	}

	/**
	 * update canvas with new bitmap
	 * @param bitmap {object}
	 */
	update (bitmap) {
		var output = null;
		if (bitmap.isCompress) {
			output = decompress(bitmap);
		}
		else {
			output = reverse(bitmap);
		}
		this.pending.push({output: output, left: bitmap.destLeft, top: bitmap.destTop});
		if (!this.scheduled) {
			this.scheduled = true;
			requestAnimationFrame(() => this.flush());
		}
	}

	// 把队列里累积的位图在同一个动画帧内一次性画完
	flush () {
		this.scheduled = false;
		var list = this.pending;
		this.pending = [];
		for (var i = 0; i < list.length; i++) {
			var item = list[i];
			var imageData = this.ctx.createImageData(item.output.width, item.output.height);
			imageData.data.set(item.output.data);
			this.ctx.putImageData(imageData, item.left, item.top);
		}
	}
}