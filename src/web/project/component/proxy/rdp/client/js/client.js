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

import {Mstsc} from './mstsc'
import {ws} from "../../../../../util/ws";
import {CmdType, WsData} from "../../../../../../../common/frame/WsData";

/**
 * RDP 性能标志位，按悬停选项组合出实际发送的 perfFlags
 */
function build_perf_flags(options) {
	// 基础：关菜单动画、关主题、关光标阴影
	var flags = 0x04 | 0x08 | 0x20;
	if (!options.show_wallpaper) {
		flags |= 0x01;
	}
	// 关闭该标志后拖动窗口时画面实时跟随，代价是传输量略增
	if (!options.smooth_drag) {
		flags |= 0x02;
	}
	return flags;
}

/**
 * Mouse button mapping
 * @param button {integer} client button number
 */
function mouseButtonMap(button) {
	switch(button) {
		case 0:
			return 1;
		case 2:
			return 2;
		default:
			return 0;
	}
};
export class Client {

	constructor(canvas) {
		this.canvas = canvas;
		// // create renderer
		this.render = new Mstsc.Canvas.create(this.canvas);
		// this.socket = null;
		this.activeSession = false;
		this.install();
	}

	// 把屏幕坐标换算成画布真实像素坐标（canvas 被 CSS 等比缩放时必需）
	pos(e) {
		var offset = Mstsc.elementOffset(this.canvas);
		var rect = this.canvas.getBoundingClientRect();
		var sx = rect.width ? this.canvas.width / rect.width : 1;
		var sy = rect.height ? this.canvas.height / rect.height : 1;
		return {
			x: Math.round((e.clientX - offset.left) * sx),
			y: Math.round((e.clientY - offset.top) * sy)
		};
	}

	close(){
		this.activeSession = false;
	}

	install () {
		var self = this;
		// bind mouse move event
		this.canvas.addEventListener('mousemove', function (e) {

			var p = self.pos(e);
			ws.sendData(CmdType.mouse,{
				x:p.x,
				y:p.y,
				button:0,
				isPressed:false
			})
			e.preventDefault || !self.activeSession();
			return false;
		});
		this.canvas.addEventListener('mousedown', function (e) {

			var p = self.pos(e);
			ws.sendData(CmdType.mouse,{
				x:p.x,
				y:p.y,
				button:mouseButtonMap(e.button),
				isPressed:true
			})
			e.preventDefault();
			return false;
		});
		this.canvas.addEventListener('mouseup', function (e) {
			if ( !self.activeSession) return;
			var p = self.pos(e);
			ws.sendData(CmdType.mouse,{
				x:p.x,
				y:p.y,
				button:mouseButtonMap(e.button),
				isPressed:false
			})
			e.preventDefault();
			return false;
		});
		this.canvas.addEventListener('contextmenu', function (e) {
			if (  !self.activeSession) return;

			var p = self.pos(e);
			ws.sendData(CmdType.mouse,{
				x:p.x,
				y:p.y,
				button:mouseButtonMap(e.button),
				isPressed:false
			})
			e.preventDefault();
			return false;
		});
		this.canvas.addEventListener('DOMMouseScroll', function (e) {
			if (!self.activeSession) return;

			var isHorizontal = false;
			var delta = e.detail;
			var step = Math.round(Math.abs(delta) * 15 / 8);

			var p = self.pos(e);
			ws.sendData(CmdType.wheel,{
				x:p.x,
				y:p.y,
				step,
				isNegative:delta > 0,
				isHorizontal
			})
			e.preventDefault();
			return false;
		});
		this.canvas.addEventListener('mousewheel', function (e) {
			if (!self.activeSession) return;

			var isHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
			var delta = isHorizontal?e.deltaX:e.deltaY;
			var step = Math.round(Math.abs(delta) * 15 / 8);

			var p = self.pos(e);
			ws.sendData(CmdType.wheel,{
				x:p.x,
				y:p.y,
				step,
				isNegative:delta > 0,
				isHorizontal
			})
			e.preventDefault();
			return false;
		});

		// bind keyboard event
		window.addEventListener('keydown', function (e) {
			if (!self.activeSession) return;
			ws.sendData(CmdType.scancode,{
				code:Mstsc.scancode(e),
				isPressed:true
			})

			e.preventDefault();
			return false;
		});
		window.addEventListener('keyup', function (e) {
			if ( !self.activeSession) return;
			ws.sendData(CmdType.scancode,{
				code:Mstsc.scancode(e),
				isPressed:false
			})
			e.preventDefault();
			return false;
		});

		return this;
	}
	/**
	 * connect
	 * @param ip {string} ip target for rdp
	 * @param domain {string} microsoft domain
	 * @param username {string} session username
	 * @param password {string} session password
	 * @param next {function} asynchrone end callback
	 */
	connect  (ip, domain,port, username, password, next, options) {
		options = options || {};

		// start connection
		var self = this;
		ws.addMsg(CmdType.rdp_connect,(wsData)=>{
			console.log('[mstsc.js] connected');
			self.activeSession = true;
		});
		ws.addMsg(CmdType.rdp_bitmap,(wsData)=>{
			const bitmap = wsData.context;
			bitmap.data = wsData.bin_context;
			self.render.update(bitmap);
		});
		ws.addMsg(CmdType.rdp_close,(wsData)=>{
			next(null);
			console.log('[mstsc.js] close');
			self.activeSession = false;
		});
		ws.addMsg(CmdType.rdp_error,(wsData)=>{
			// next(err);
			// console.log('[mstsc.js] error : ' + err.code + '(' + err.message + ')');
			self.activeSession = false;
		});
		const wsData = new WsData();
		wsData.cmdType = CmdType.infos;
		wsData.context = {
			ip : ip.indexOf(":")>-1 ? ip.split(":")[0] : ip,
			port : port,
			screen : {
				width : this.canvas.width,
				height : this.canvas.height
			},
			perfFlags : build_perf_flags(options),
			domain : domain,
			username : username,
			password : password,
			locale : Mstsc.locale()
		}
		ws.send(wsData)


	}
}
