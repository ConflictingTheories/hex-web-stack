import React, { useState, useRef, useEffect } from 'react';
import { Play, Pause, RotateCcw, ChevronRight, AlertCircle } from 'lucide-react';

const ReverseEngineeringTool = () => {
  // Register service worker for PWA
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/service-worker.js')
        .then((registration) => {
          console.log('Service Worker registered with scope:', registration.scope);
        })
        .catch((error) => {
          console.log('Service Worker registration failed:', error);
        });
    }
  }, []);
  const [bytecode, setBytecode] = useState('55 89 E5 83 EC 10 C7 45 FC 05 00 00 00 8B 45 FC 83 C0 0A 89 45 F8 8B 45 F8 C9 C3');
  const [disassembly, setDisassembly] = useState([]);
  const [stack, setStack] = useState([]);
  const [registers, setRegisters] = useState({
    EAX: 0, EBX: 0, ECX: 0, EDX: 0,
    ESP: 0x1000, EBP: 0x1000, ESI: 0, EDI: 0,
    EIP: 0
  });
  const [currentInstruction, setCurrentInstruction] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [memory, setMemory] = useState({});
  const intervalRef = useRef(null);

  // x86 opcode mapping (simplified subset)
  const opcodeMap = {
    0x55: { mnem: 'push', ops: ['ebp'], len: 1 },
    0x89: { mnem: 'mov', ops: null, len: 2 }, // needs ModR/M
    0x83: { mnem: 'sub/add', ops: null, len: 3 }, // needs ModR/M
    0xC7: { mnem: 'mov', ops: null, len: 7 }, // immediate to mem
    0x8B: { mnem: 'mov', ops: null, len: 2 }, // needs ModR/M
    0xC9: { mnem: 'leave', ops: [], len: 1 },
    0xC3: { mnem: 'ret', ops: [], len: 1 },
    0x50: { mnem: 'push', ops: ['eax'], len: 1 },
    0x51: { mnem: 'push', ops: ['ecx'], len: 1 },
    0x52: { mnem: 'push', ops: ['edx'], len: 1 },
    0x53: { mnem: 'push', ops: ['ebx'], len: 1 },
    0x58: { mnem: 'pop', ops: ['eax'], len: 1 },
    0x59: { mnem: 'pop', ops: ['ecx'], len: 1 },
    0x5A: { mnem: 'pop', ops: ['edx'], len: 1 },
    0x5B: { mnem: 'pop', ops: ['ebx'], len: 1 },
    0x5D: { mnem: 'pop', ops: ['ebp'], len: 1 },
  };

  const regNames = ['eax', 'ecx', 'edx', 'ebx', 'esp', 'ebp', 'esi', 'edi'];

  const parseModRM = (modrm, bytes, offset) => {
    const mod = (modrm >> 6) & 0x3;
    const reg = (modrm >> 3) & 0x7;
    const rm = modrm & 0x7;
    
    const regName = regNames[reg];
    const rmName = regNames[rm];
    
    if (mod === 0x3) {
      return { src: rmName, dst: regName, disp: 0, len: 0 };
    } else if (mod === 0x1) {
      const disp = bytes[offset] >= 128 ? bytes[offset] - 256 : bytes[offset];
      return { src: `[${rmName}${disp >= 0 ? '+' : ''}0x${Math.abs(disp).toString(16)}]`, dst: regName, disp, len: 1 };
    } else if (mod === 0x2) {
      const disp = (bytes[offset+1] << 8) | bytes[offset];
      return { src: `[${rmName}+0x${disp.toString(16)}]`, dst: regName, disp, len: 4 };
    }
    return { src: `[${rmName}]`, dst: regName, disp: 0, len: 0 };
  };

  const disassembleBytes = (hexString) => {
    const bytes = hexString.trim().split(/\s+/).map(b => parseInt(b, 16));
    const instructions = [];
    let i = 0;
    let addr = 0x401000;

    while (i < bytes.length) {
      const opcode = bytes[i];
      const instr = { addr, bytes: [], mnem: 'db', operands: `0x${opcode.toString(16)}`, raw: opcode };

      if (opcodeMap[opcode]) {
        const info = opcodeMap[opcode];
        instr.mnem = info.mnem;
        instr.bytes = bytes.slice(i, i + info.len);

        if (opcode === 0x89 && i + 1 < bytes.length) {
          const modrm = bytes[i + 1];
          const parsed = parseModRM(modrm, bytes, i + 2);
          instr.operands = `${parsed.src}, ${parsed.dst}`;
          instr.len = 2 + parsed.len;
          instr.bytes = bytes.slice(i, i + instr.len);
          instr.modRM = { modrm, ...parsed };
        } else if (opcode === 0x8B && i + 1 < bytes.length) {
          const modrm = bytes[i + 1];
          const parsed = parseModRM(modrm, bytes, i + 2);
          instr.operands = `${parsed.dst}, ${parsed.src}`;
          instr.len = 2 + parsed.len;
          instr.bytes = bytes.slice(i, i + instr.len);
          instr.modRM = { modrm, ...parsed };
        } else if (opcode === 0x83 && i + 2 < bytes.length) {
          const modrm = bytes[i + 1];
          const imm = bytes[i + 2];
          const reg = (modrm >> 3) & 0x7;
          const rm = modrm & 0x7;
          const op = reg === 5 ? 'sub' : 'add';
          instr.mnem = op;
          instr.operands = `${regNames[rm]}, 0x${imm.toString(16)}`;
          instr.len = 3;
          instr.bytes = bytes.slice(i, i + 3);
          instr.imm = imm;
        } else if (opcode === 0xC7 && i + 6 < bytes.length) {
          const modrm = bytes[i + 1];
          const disp = bytes[i + 2] >= 128 ? bytes[i + 2] - 256 : bytes[i + 2];
          const imm = (bytes[i + 6] << 24) | (bytes[i + 5] << 16) | (bytes[i + 4] << 8) | bytes[i + 3];
          const rm = modrm & 0x7;
          instr.operands = `dword ptr [${regNames[rm]}${disp >= 0 ? '+' : ''}0x${Math.abs(disp).toString(16)}], 0x${imm.toString(16)}`;
          instr.len = 7;
          instr.bytes = bytes.slice(i, i + 7);
          instr.disp = disp;
          instr.imm = imm;
        } else if (info.ops) {
          instr.operands = info.ops.join(', ');
          instr.len = info.len;
        } else {
          instr.len = info.len;
          instr.operands = '';
        }

        i += instr.len || 1;
      } else {
        instr.bytes = [opcode];
        i++;
      }

      addr += instr.bytes.length;
      instructions.push(instr);
    }

    return instructions;
  };

  const executeInstruction = (instr, regs, stk, mem) => {
    const newRegs = { ...regs };
    const newStack = [...stk];
    const newMem = { ...mem };

    const getReg = (name) => {
      const upper = name.toUpperCase();
      return newRegs[upper] !== undefined ? newRegs[upper] : 0;
    };

    const setReg = (name, val) => {
      const upper = name.toUpperCase();
      if (newRegs[upper] !== undefined) {
        newRegs[upper] = val & 0xFFFFFFFF;
      }
    };

    switch (instr.mnem) {
      case 'push':
        if (instr.operands) {
          const reg = instr.operands;
          newRegs.ESP -= 4;
          newStack.unshift({ addr: newRegs.ESP, value: getReg(reg), label: reg });
        }
        break;

      case 'pop':
        if (instr.operands && newStack.length > 0) {
          const reg = instr.operands;
          const val = newStack[0].value;
          setReg(reg, val);
          newStack.shift();
          newRegs.ESP += 4;
        }
        break;

      case 'mov':
        if (instr.modRM) {
          const { src, dst, disp } = instr.modRM;
          if (src.includes('[')) {
            const baseReg = src.match(/\[(\w+)/)?.[1];
            const addr = getReg(baseReg) + disp;
            setReg(dst, newMem[addr] || 0);
          } else if (dst.includes('[')) {
            const baseReg = dst.match(/\[(\w+)/)?.[1];
            const addr = getReg(baseReg) + disp;
            newMem[addr] = getReg(src);
          } else {
            setReg(dst, getReg(src));
          }
        } else if (instr.disp !== undefined && instr.imm !== undefined) {
          const baseReg = instr.operands.match(/\[(\w+)/)?.[1];
          if (baseReg) {
            const addr = getReg(baseReg) + instr.disp;
            newMem[addr] = instr.imm;
          }
        }
        break;

      case 'sub':
        if (instr.imm !== undefined) {
          const reg = instr.operands.split(',')[0].trim();
          setReg(reg, getReg(reg) - instr.imm);
        }
        break;

      case 'add':
        if (instr.imm !== undefined) {
          const reg = instr.operands.split(',')[0].trim();
          setReg(reg, getReg(reg) + instr.imm);
        } else if (instr.modRM) {
          const parts = instr.operands.split(',').map(p => p.trim());
          setReg(parts[0], getReg(parts[0]) + getReg(parts[1]));
        }
        break;

      case 'leave':
        newRegs.ESP = newRegs.EBP;
        if (newStack.length > 0) {
          newRegs.EBP = newStack[0].value;
          newStack.shift();
          newRegs.ESP += 4;
        }
        break;

      case 'ret':
        break;
    }

    return { regs: newRegs, stack: newStack, mem: newMem };
  };

  const handleDisassemble = () => {
    const result = disassembleBytes(bytecode);
    setDisassembly(result);
    setCurrentInstruction(0);
    setStack([]);
    setRegisters({
      EAX: 0, EBX: 0, ECX: 0, EDX: 0,
      ESP: 0x1000, EBP: 0x1000, ESI: 0, EDI: 0,
      EIP: result[0]?.addr || 0
    });
    setMemory({});
  };

  const stepInstruction = () => {
    if (currentInstruction >= disassembly.length) return;

    const instr = disassembly[currentInstruction];
    const result = executeInstruction(instr, registers, stack, memory);
    
    setRegisters({ ...result.regs, EIP: disassembly[currentInstruction + 1]?.addr || result.regs.EIP });
    setStack(result.stack);
    setMemory(result.mem);
    setCurrentInstruction(prev => prev + 1);
  };

  const handleReset = () => {
    setCurrentInstruction(0);
    setStack([]);
    setRegisters({
      EAX: 0, EBX: 0, ECX: 0, EDX: 0,
      ESP: 0x1000, EBP: 0x1000, ESI: 0, EDI: 0,
      EIP: disassembly[0]?.addr || 0
    });
    setMemory({});
    setIsRunning(false);
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
    }
  };

  const toggleRun = () => {
    if (isRunning) {
      setIsRunning(false);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    } else {
      setIsRunning(true);
      intervalRef.current = setInterval(() => {
        stepInstruction();
      }, 500);
    }
  };

  useEffect(() => {
    if (currentInstruction >= disassembly.length && isRunning) {
      setIsRunning(false);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    }
  }, [currentInstruction, disassembly.length, isRunning]);

  useEffect(() => {
    handleDisassemble();
  }, []);

  return (
    <div className="min-h-screen bg-gray-900 text-gray-100 p-4">
      <div className="max-w-7xl mx-auto">
        <h1 className="text-3xl font-bold mb-6 text-blue-400">Reverse Engineering Toolkit</h1>
        
        <div className="bg-gray-800 rounded-lg p-4 mb-4">
          <label className="block text-sm font-medium mb-2">Machine Code (Hex Bytes)</label>
          <textarea
            value={bytecode}
            onChange={(e) => setBytecode(e.target.value)}
            className="w-full bg-gray-700 text-gray-100 p-3 rounded font-mono text-sm h-24 resize-none"
            placeholder="Enter hex bytes (e.g., 55 89 E5 83 EC 10)"
          />
          <button
            onClick={handleDisassemble}
            className="mt-2 bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded text-sm font-medium"
          >
            Disassemble
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-gray-800 rounded-lg p-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold text-blue-400">Disassembly</h2>
              <div className="flex gap-2">
                <button
                  onClick={toggleRun}
                  className="bg-green-600 hover:bg-green-700 p-2 rounded"
                  disabled={currentInstruction >= disassembly.length}
                >
                  {isRunning ? <Pause size={20} /> : <Play size={20} />}
                </button>
                <button
                  onClick={stepInstruction}
                  className="bg-yellow-600 hover:bg-yellow-700 p-2 rounded"
                  disabled={currentInstruction >= disassembly.length}
                >
                  <ChevronRight size={20} />
                </button>
                <button
                  onClick={handleReset}
                  className="bg-red-600 hover:bg-red-700 p-2 rounded"
                >
                  <RotateCcw size={20} />
                </button>
              </div>
            </div>
            
            <div className="font-mono text-sm space-y-1 max-h-96 overflow-y-auto">
              {disassembly.map((instr, idx) => (
                <div
                  key={idx}
                  className={`flex gap-4 p-2 rounded ${
                    idx === currentInstruction ? 'bg-blue-900 border-l-4 border-blue-400' :
                    idx < currentInstruction ? 'bg-gray-700 opacity-60' : ''
                  }`}
                >
                  <span className="text-gray-400 w-20">{instr.addr.toString(16).padStart(8, '0')}</span>
                  <span className="text-green-400 w-32">
                    {instr.bytes.map(b => b.toString(16).padStart(2, '0')).join(' ')}
                  </span>
                  <span className="text-yellow-400 w-16">{instr.mnem}</span>
                  <span className="text-gray-200">{instr.operands}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <div className="bg-gray-800 rounded-lg p-4">
              <h2 className="text-xl font-bold mb-4 text-blue-400">Registers</h2>
              <div className="font-mono text-sm space-y-2">
                {Object.entries(registers).map(([reg, val]) => (
                  <div key={reg} className="flex justify-between">
                    <span className="text-yellow-400">{reg}:</span>
                    <span className="text-green-400">0x{val.toString(16).padStart(8, '0')}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-gray-800 rounded-lg p-4">
              <h2 className="text-xl font-bold mb-4 text-blue-400">Stack</h2>
              <div className="font-mono text-sm space-y-1 max-h-64 overflow-y-auto">
                {stack.length === 0 ? (
                  <div className="text-gray-500 text-center py-4">Stack Empty</div>
                ) : (
                  stack.map((item, idx) => (
                    <div key={idx} className="flex justify-between bg-gray-700 p-2 rounded">
                      <span className="text-gray-400">0x{item.addr.toString(16)}</span>
                      <span className="text-green-400">0x{item.value.toString(16).padStart(8, '0')}</span>
                      <span className="text-blue-400">{item.label}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 bg-blue-900 border border-blue-700 rounded-lg p-4">
          <div className="flex items-start gap-2">
            <AlertCircle className="text-blue-400 flex-shrink-0 mt-1" size={20} />
            <div className="text-sm">
              <p className="font-bold mb-1">Instructions:</p>
              <p>Enter x86 machine code as hex bytes, click Disassemble, then use Play/Step to execute. This is a simplified x86 emulator for learning.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReverseEngineeringTool;