use std::env;
use std::fs;
use std::process::ExitCode;
use std::time::Instant;

#[derive(Default)]
struct Args {
    model: String,
    vad: String,
    wav: String,
    language: String,
    threads: usize,
    beam: usize,
    context_title: String,
    context_caption: String,
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args {
        language: "fa".to_string(),
        threads: 4,
        beam: 4,
        ..Default::default()
    };
    let mut it = env::args().skip(1);
    while let Some(arg) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("missing value for {arg}"));
        match arg.as_str() {
            "--model" => args.model = value()?,
            "--vad" => args.vad = value()?,
            "--wav" => args.wav = value()?,
            "--language" => args.language = value()?,
            "--threads" => {
                args.threads = value()?.parse().map_err(|_| "invalid --threads".to_string())?;
            }
            "--beam" => {
                args.beam = value()?.parse().map_err(|_| "invalid --beam".to_string())?;
            }
            "--context-title" => args.context_title = value()?,
            "--context-caption" => args.context_caption = value()?,
            "--help" | "-h" => {
                println!(
                    "Usage: tarfandyar-tinyasr --model fa.tzf --vad silero_vad.onnx --wav audio.wav [--language fa] [--threads 4] [--beam 4] [--context-title TEXT] [--context-caption TEXT]"
                );
                std::process::exit(0);
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    if args.model.is_empty() || args.vad.is_empty() || args.wav.is_empty() {
        return Err("--model, --vad and --wav are required".to_string());
    }
    Ok(args)
}

/// Reads the mono 16 kHz PCM16 WAV produced by Tarfandyar's ffmpeg step.
fn read_wav_pcm16(path: &str) -> Result<Vec<f32>, String> {
    let bytes = fs::read(path).map_err(|e| format!("cannot read wav: {e}"))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("input is not a WAV file".to_string());
    }
    let mut offset = 12usize;
    let mut channels = 0u16;
    let mut sample_rate = 0u32;
    let mut bits = 0u16;
    let mut audio_format = 0u16;
    let mut data: Option<&[u8]> = None;
    while offset + 8 <= bytes.len() {
        let chunk = &bytes[offset..offset + 4];
        let size = u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().unwrap()) as usize;
        let start = offset + 8;
        let end = start.saturating_add(size).min(bytes.len());
        match chunk {
            b"fmt " if end - start >= 16 => {
                audio_format = u16::from_le_bytes(bytes[start..start + 2].try_into().unwrap());
                channels = u16::from_le_bytes(bytes[start + 2..start + 4].try_into().unwrap());
                sample_rate = u32::from_le_bytes(bytes[start + 4..start + 8].try_into().unwrap());
                bits = u16::from_le_bytes(bytes[start + 14..start + 16].try_into().unwrap());
            }
            b"data" => data = Some(&bytes[start..end]),
            _ => {}
        }
        offset = start + size + (size % 2);
    }
    if audio_format != 1 || channels != 1 || sample_rate != 16_000 || bits != 16 {
        return Err(format!(
            "expected mono 16 kHz PCM16 WAV, got format={audio_format} channels={channels} sample_rate={sample_rate} bits={bits}"
        ));
    }
    let data = data.ok_or_else(|| "WAV has no data chunk".to_string())?;
    Ok(data
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect())
}

fn json_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn run() -> Result<(), String> {
    let args = parse_args()?;
    let started = Instant::now();
    let audio = read_wav_pcm16(&args.wav)?;
    let mut models = tinyasr::Models::load_file(&args.model, &args.vad)
        .map_err(|e| format!("cannot load TinyASR model: {e}"))?;
    models.set_threads(args.threads.max(1));
    let mut transcription = tinyasr::Transcription::new(&models, &args.language, args.beam.max(1))
        .map_err(|e| format!("cannot start TinyASR transcription: {e}"))?;
    if !args.context_title.trim().is_empty() || !args.context_caption.trim().is_empty() {
        transcription.set_context(
            &[
                (args.context_title.as_str(), 2.0),
                (args.context_caption.as_str(), 1.3),
            ],
            0.0,
        );
    }
    for chunk in audio.chunks(16_000) {
        transcription.push(chunk);
    }
    transcription.finish();

    let mut words = Vec::new();
    for piece in transcription.by_ref() {
        words.extend(piece);
    }
    let mut text = String::new();
    for (i, word) in words.iter().enumerate() {
        if word.text == "\n" || word.text == "\n\n" {
            text.push_str(&word.text);
        } else {
            if i > 0 && !word.join && !text.ends_with([' ', '\n']) {
                text.push(' ');
            }
            text.push_str(&word.text);
        }
    }
    let words_json = words
        .iter()
        .map(|w| {
            format!(
                "{{\"text\":\"{}\",\"start\":{:.3},\"end\":{:.3},\"join\":{}}}",
                json_escape(&w.text),
                w.start,
                w.end,
                w.join
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    println!(
        "{{\"ok\":true,\"provider\":\"tinyasr\",\"language\":\"{}\",\"text\":\"{}\",\"words\":[{}],\"audioSeconds\":{:.3},\"elapsedMs\":{}}}",
        json_escape(transcription.lang()),
        json_escape(text.trim()),
        words_json,
        audio.len() as f64 / 16_000.0,
        started.elapsed().as_millis()
    );
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{{\"ok\":false,\"error\":\"{}\"}}", json_escape(&error));
            ExitCode::FAILURE
        }
    }
}
