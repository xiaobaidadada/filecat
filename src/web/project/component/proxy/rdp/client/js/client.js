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
		// 记录挂在 window 上的键盘/鼠标监听，close 时要摘掉
		this.window_listeners = [];
		// 记录挂在 canvas 上的鼠标监听，close 时要摘掉
		this.canvas_listeners = [];
		// 记录本次连接注册的 ws 监听，重连前要先摘掉，否则旧实例也会跟着收到消息
		this.ws_listeners = [];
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
		// 摘掉 window 监听，否则旧实例在后台继续收键盘、把按键发到新会话
		this.off_window();
		// 摘掉 canvas 监听，避免同一 canvas 上叠加多份鼠标事件
		this.off_canvas();
		// 摘掉本次连接注册的 ws 监听，避免旧实例跟着收到 rdp_connect 被重新激活
		for (const item of this.ws_listeners) {
			ws.off_message(`message_${item.cmdType}`, item.handler);
		}
		this.ws_listeners = [];
	}

	install () {
		var self = this;
		// bind mouse move event
		this.on_canvas('mousemove', function (e) {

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
		this.on_canvas('mousedown', function (e) {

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
		this.on_canvas('mouseup', function (e) {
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
		this.on_canvas('contextmenu', function (e) {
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
		this.on_canvas('DOMMouseScroll', function (e) {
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
		this.on_canvas('mousewheel', function (e) {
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
		this.on_window('keydown', function (e) {
			if (!self.activeSession) return;
			ws.sendData(CmdType.scancode,{
				code:Mstsc.scancode(e),
				isPressed:true
			})

			e.preventDefault();
			return false;
		});
		this.on_window('keyup', function (e) {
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

	/** 挂一个 window 监听并记下来，close 时统一摘掉 */
	on_window(type, handler) {
		window.addEventListener(type, handler);
		this.window_listeners.push({type, handler});
	}

	/** 摘掉所有 window 监听 */
	off_window() {
		for (const item of this.window_listeners) {
			window.removeEventListener(item.type, item.handler);
		}
		this.window_listeners = [];
	}

	/** 挂一个 canvas 监听并记下来，close 时统一摘掉 */
	on_canvas(type, handler) {
		this.canvas.addEventListener(type, handler);
		this.canvas_listeners.push({type, handler});
	}

	/** 摘掉所有 canvas 监听 */
	off_canvas() {
		for (const item of this.canvas_listeners) {
			this.canvas.removeEventListener(item.type, item.handler);
		}
		this.canvas_listeners = [];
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
		// 先摘掉上一次连接注册的监听，避免同一实例多次 connect 时重复收消息
		for (const item of this.ws_listeners) {
			ws.off_message(`message_${item.cmdType}`, item.handler);
		}
		this.ws_listeners = [];
		const on = (cmdType, handler) => {
			this.ws_listeners.push({cmdType, handler});
			ws.addMsg(cmdType, handler);
		};
		on(CmdType.rdp_connect,(wsData)=>{
			console.log('[mstsc.js] connected');
			self.activeSession = true;
		});
		on(CmdType.rdp_bitmap,(wsData)=>{
			const bitmap = wsData.context;
			bitmap.data = wsData.bin_context;
			self.render.update(bitmap);
		});
		on(CmdType.rdp_close,(wsData)=>{
			next(null);
			console.log('[mstsc.js] close');
			self.activeSession = false;
		});
		on(CmdType.rdp_error,(wsData)=>{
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
